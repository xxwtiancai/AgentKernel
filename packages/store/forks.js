/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { Identity, Roster } from "../agentkernel/membership.js" */
/** @import { ForkAuthority, ForkRef, ForkInput, ForkProject, ForkView, ForkStore, ForkRelation, ForkDetail } from "../agentkernel/forks.js" */
import { id, uniqueIds } from "../core/graph.js";
import { active, checkAccess } from "../core/membership.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "./migration.js";
import { transaction } from "./transaction.js";

/** @param {"denied" | "conflict"} code @returns {never} */
function fail(code) {
  throw Object.assign(new Error("Session fork " + code), { code });
}

/** @param {Identity} person @returns {Identity} */
function identity(person) {
  const { scope, actor, instance, generation } = person;
  id(scope);
  id(actor);
  id(instance);
  if (!Number.isSafeInteger(generation) || generation < 0) throw new TypeError("Invalid generation");
  return { scope, actor, instance, generation };
}

/** @param {ForkRef["workspace"]} input */
function workspace(input) {
  id(input.id);
  id(input.instance);
  return { id: input.id, instance: input.instance };
}

/** @param {ForkRef} ref @returns {ForkRef} */
function reference(ref) {
  id(ref.id);
  return { id: ref.id, session: identity(ref.session), workspace: workspace(ref.workspace) };
}

/** @param {Roster} roster @param {Identity} person @param {"user" | "session"} kind */
function live(roster, person, kind) {
  const member = active(roster, person.actor);
  return person.scope === roster.scope && member?.kind === kind && member.visibility === "managed" &&
    member.instance === person.instance && member.generation === person.generation;
}

/** @param {ForkAuthority} auth @param {ForkProject | null} project */
function permitted(auth, project) {
  return project === null || project.scope === auth.roster.scope && auth.projects.some(
    p => p.scope === project.scope && p.id === project.id);
}

/** @param {ForkAuthority} auth @param {ForkRef} ref */
function accessible(auth, ref) {
  return auth.workspaces.some(w => w.id === ref.workspace.id && w.instance === ref.workspace.instance);
}

/** @param {Record<string, unknown>} row @returns {ForkView} */
function decode(row) {
  return {
    ref: JSON.parse(String(row.ref)), title: JSON.parse(String(row.title)), group: JSON.parse(String(row.family)),
    parent: JSON.parse(String(row.creator)), project: JSON.parse(String(row.project)),
    archived: row.archived === 1, revision: Number(row.revision),
  };
}

/** @param {Connection} db @param {string} scope @param {() => ForkAuthority} current @returns {ForkStore} */
export function openForks(db, scope, current) {
  id(scope);
  const area = canonical(scope);
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_fork_rosters (
    area TEXT PRIMARY KEY, revision INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_families (
    area TEXT NOT NULL, family TEXT NOT NULL, owner TEXT NOT NULL, project TEXT NOT NULL,
    archived INTEGER NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(area,family)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_forks (
    area TEXT NOT NULL, node TEXT NOT NULL, family TEXT NOT NULL, parent TEXT NOT NULL,
    creator TEXT NOT NULL, ref TEXT NOT NULL, title TEXT NOT NULL, original TEXT NOT NULL,
    PRIMARY KEY(area,node)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS agentkernel_fork_family ON agentkernel_forks(area,family);
  CREATE INDEX IF NOT EXISTS agentkernel_fork_parent ON agentkernel_forks(area,parent);
  CREATE TABLE IF NOT EXISTS agentkernel_fork_sessions (
    area TEXT NOT NULL, session TEXT NOT NULL, node TEXT NOT NULL, previous TEXT NOT NULL,
    PRIMARY KEY(area,session)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_fork_blockers (
    area TEXT NOT NULL, dependent TEXT NOT NULL, blocker TEXT NOT NULL, PRIMARY KEY(area,dependent,blocker)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS agentkernel_fork_reverse ON agentkernel_fork_blockers(area,blocker)`);
  const minimum = db.prepare("SELECT revision FROM agentkernel_fork_rosters WHERE area=?");
  const remember = db.prepare(`INSERT INTO agentkernel_fork_rosters VALUES (?,?)
    ON CONFLICT(area) DO UPDATE SET revision=excluded.revision`);
  const find = db.prepare(`SELECT n.*, f.owner, f.project, f.archived, f.revision FROM agentkernel_forks n
    JOIN agentkernel_families f USING(area,family) WHERE n.area=? AND n.node=?`);
  const binding = db.prepare("SELECT node, previous FROM agentkernel_fork_sessions WHERE area=? AND session=?");
  const members = db.prepare("SELECT ref FROM agentkernel_forks WHERE area=? AND family=?");
  const insert = db.prepare("INSERT INTO agentkernel_forks VALUES (?,?,?,?,?,?,?,?)");
  const bind = db.prepare("INSERT INTO agentkernel_fork_sessions VALUES (?,?,?,?)");
  const block = db.prepare("INSERT INTO agentkernel_fork_blockers VALUES (?,?,?)");
  const create = db.prepare("INSERT INTO agentkernel_families VALUES (?,?,?,?,0,1)");
  const revise = db.prepare("UPDATE agentkernel_families SET revision=revision+1 WHERE area=? AND family=?");
  const replace = db.prepare("UPDATE agentkernel_forks SET ref=? WHERE area=? AND node=?");
  const change = db.prepare(`UPDATE agentkernel_families SET project=?, archived=?, revision=revision+1
    WHERE area=? AND family=?`);
  const edges = db.prepare(`WITH anchor(org,me,origin) AS (VALUES (?,?,?))
    SELECT node, 'parent' AS relation FROM anchor JOIN agentkernel_forks ON area=org AND node=origin
    UNION ALL SELECT node, 'child' FROM anchor JOIN agentkernel_forks ON area=org AND parent=me
    UNION ALL SELECT node, 'sibling' FROM anchor JOIN agentkernel_forks
      ON area=org AND parent=origin AND parent<>'null' AND node<>me
    UNION ALL SELECT blocker, 'blocked-by' FROM anchor JOIN agentkernel_fork_blockers ON area=org AND dependent=me
    UNION ALL SELECT dependent, 'blocks' FROM anchor JOIN agentkernel_fork_blockers ON area=org AND blocker=me
    ORDER BY node, relation`);

  /** @param {"user" | "session"} kind */
  function authority(kind) {
    const auth = current();
    if (auth?.authorized !== true || auth.roster?.scope !== scope ||
        !live(auth.roster, identity(auth.identity), kind)) fail("denied");
    const revision = auth.roster.revision;
    const observed = Number(minimum.get(area)?.revision ?? -1);
    if (!Number.isSafeInteger(revision) || revision < 0 || revision < observed) fail("denied");
    if (revision > observed) remember.run(area, revision);
    return auth;
  }

  /** @param {ForkAuthority} auth @param {string} name */
  function owned(auth, name) {
    id(name);
    const row = find.get(area, canonical(name));
    if (!row || row.owner !== canonical(identity(auth.identity))) fail("denied");
    const view = decode(row);
    if (!permitted(auth, view.project) || !accessible(auth, view.ref) ||
        (view.parent && !accessible(auth, view.parent))) fail("denied");
    return view;
  }

  /** @param {ForkAuthority} auth @param {ForkRef} ref */
  function exact(auth, ref) {
    const view = owned(auth, ref.id);
    if (view.archived || canonical(view.ref) !== canonical(ref)) fail("conflict");
    return view;
  }

  /** @param {ForkAuthority} auth @param {Identity} session */
  function target(auth, session) {
    if (!live(auth.roster, session, "session") ||
        !checkAccess(auth.roster, { ...auth.identity, action: "delegate", target: session.actor })) fail("denied");
  }

  /** @param {ForkAuthority} auth @param {ForkProject | null} input */
  function destination(auth, input) {
    if (input === null) return null;
    id(input.id);
    if (!permitted(auth, input)) fail("denied");
    return { scope, id: input.id };
  }

  /** @param {ForkInput} input @param {ForkRef | null} parent @param {ForkProject | null} project
   * @returns {"applied" | "duplicate"} */
  function add(input, parent, project) {
    const auth = authority("user");
    const ref = reference(input.ref);
    const blockers = (input.blockedBy ?? []).map(reference);
    uniqueIds(blockers.map(b => b.id));
    id(input.title);
    target(auth, ref.session);
    if (!accessible(auth, ref)) fail("denied");
    const group = parent ? exact(auth, parent).group : ref.id;
    if (parent && (!live(auth.roster, parent.session, "session") ||
        !checkAccess(auth.roster, { ...parent.session, action: "delegate", target: ref.session.actor }))) fail("denied");
    for (const blocker of blockers) exact(auth, blocker);
    const owner = canonical(identity(auth.identity));
    const node = canonical(ref.id);
    const family = canonical(group);
    const session = canonical(ref.session);
    const location = destination(auth, project);
    const original = canonical({ ref, parent, blockers, title: input.title, project: location });
    const prior = find.get(area, node);
    if (prior) {
      exact(auth, ref);
      if (prior.original !== original) fail("conflict");
      return "duplicate";
    }
    if (binding.get(area, session)) fail("conflict");
    if (parent) revise.run(area, family);
    else create.run(area, family, owner, canonical(location));
    insert.run(area, node, family, canonical(parent?.id ?? null), canonical(parent),
      canonical(ref), canonical(input.title), original);
    bind.run(area, session, node, "null");
    for (const blocker of blockers) block.run(area, node, canonical(blocker.id));
    return "applied";
  }

  /** @overload @param {"brief"} format @returns {ForkRelation[]} */
  /** @overload @param {"detail"} format @returns {ForkDetail[]} */
  /** @param {"brief" | "detail"} format @returns {ForkRelation[]} */
  function related(format) {
    if (format !== "brief" && format !== "detail") throw new TypeError("Unknown relation format");
    return transaction(db, () => {
      const auth = authority("session");
      const person = identity(auth.identity);
      const session = canonical(person);
      const record = binding.get(area, session);
      const row = record && find.get(area, String(record.node));
      if (!row) fail("denied");
      const self = decode(row);
      if (canonical(self.ref.session) !== session || !accessible(auth, self.ref) ||
          !permitted(auth, self.project)) fail("denied");
      if (self.archived) return [];
      /** @type {ForkRelation[]} */
      const result = [];
      for (const edge of edges.all(area, String(row.node), String(row.parent))) {
        const linked = find.get(area, String(edge.node));
        if (!linked) continue;
        const item = decode(linked);
        const target = item.ref.session;
        if (item.archived || !permitted(auth, item.project) || !accessible(auth, item.ref) ||
            !live(auth.roster, target, "session") ||
            !checkAccess(auth.roster, { ...person, target: target.actor, action: "observe" })) continue;
        const relation = /** @type {ForkRelation["relation"]} */ (edge.relation);
        const brief = { id: item.ref.id, relation };
        if (format === "brief") result.push(brief);
        else {
          const canSend = checkAccess(auth.roster, { ...person, target: target.actor, action: "send" });
          const detail = { ...brief, ref: item.ref, title: item.title, canSend };
          result.push(detail);
        }
      }
      return result;
    });
  }

  return {
    create: (input, project) => transaction(db, () => add(input, null, project)),
    fork: (parent, input) => transaction(db, () => add(input, reference(parent), null)),
    read: name => transaction(db, () => owned(authority("user"), name)),
    related,
    reopen(previous, session) {
      return transaction(db, () => {
        const auth = authority("user");
        const prior = reference(previous);
        const view = owned(auth, prior.id);
        const next = identity(session);
        target(auth, next);
        const name = canonical(prior.id);
        const key = canonical(next);
        const before = canonical(prior);
        if (view.archived) fail("conflict");
        const used = binding.get(area, key);
        if (used) {
          if (used.previous === before && canonical(view.ref.session) === key) return "duplicate";
          fail("conflict");
        }
        if (canonical(view.ref) !== before || !auth.idle.some(r => canonical(reference(r)) === before)) fail("conflict");
        bind.run(area, key, name, before);
        replace.run(canonical({ ...prior, session: next }), area, name);
        revise.run(area, canonical(view.group));
        return "applied";
      });
    },
    change(root, expectedRevision, operation) {
      return transaction(db, () => {
        const auth = authority("user");
        const ref = reference(root);
        const view = owned(auth, ref.id);
        if (ref.id !== view.group) fail("denied");
        if (canonical(ref) !== canonical(view.ref) || expectedRevision !== view.revision) fail("conflict");
        const family = canonical(view.group);
        const kind = operation.kind;
        if (kind !== "move" && kind !== "restore" && kind !== "archive") throw new TypeError("Unknown change");
        if (view.archived !== (kind === "restore")) fail("conflict");
        const project = kind === "move" ? destination(auth, operation.project) : view.project;
        const idle = new Set(auth.idle.map(r => canonical(reference(r))));
        for (const member of members.all(area, family)) {
          const key = String(member.ref);
          if (!accessible(auth, JSON.parse(key))) fail("denied");
          if (kind !== "restore" && !idle.has(key)) fail("conflict");
        }
        change.run(canonical(project), Number(kind === "archive"), area, family);
        return view.revision + 1;
      });
    },
  };
}
