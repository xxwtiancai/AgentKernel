/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { Identity, Roster } from "../agentkernel/membership.js" */
/** @import { ContextAuthority, ContextEntry, ContextItem, ContextMessage, ContextOutput, ContextPurpose, ContextRef, ContextSelection, ContextSpace, ContextStore, ContextView, ContextVisibility } from "../agentkernel/context.js" */
import { id, uniqueIds } from "../core/graph.js";
import { active, checkAccess } from "../core/membership.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "./migration.js";
import { openStream } from "./stream.js";
import { transaction } from "./transaction.js";

/** @typedef {{ owner: Identity; since: number; revision: number; visibility: ContextVisibility; item: ContextItem | null }} Revision */
const purposes = ["work", "review", "handoff"];
const kinds = ["instruction", "role", "constraint", "message", "memory", "artifact", "summary", "pending"];
const encoder = new TextEncoder();

/** @param {unknown} value */
function bytes(value) {
  return encoder.encode(canonical(value)).length;
}

/** @param {string} code @returns {never} */
function fail(code) {
  throw Object.assign(new Error("Context " + code), { code });
}

/** @param {object} input @param {string} fields */
function shape(input, fields) {
  const allowed = fields.split(" ");
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !allowed.includes(key))) throw new TypeError("Unexpected context field");
}

/** @param {number} n @param {number} [min] */
function ordinal(n, min = 1) {
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError("Invalid context index or size");
  return n;
}

/** @param {Identity} actor @param {Roster} roster */
function live(actor, roster) {
  shape(actor, "scope actor instance generation");
  id(actor.actor);
  id(actor.instance);
  ordinal(actor.generation, 0);
  const member = active(roster, actor.actor);
  return roster.scope === actor.scope && member?.visibility === "managed" && member.generation === actor.generation &&
    member.instance === actor.instance;
}

/** @param {Identity} owner @param {Identity} reader @param {Roster} roster */
function shared(owner, reader, roster) {
  return live(owner, roster) && live(reader, roster) && reader.actor !== owner.actor &&
    checkAccess(roster, { ...reader, action: "observe", target: owner.actor }) &&
    checkAccess(roster, { ...owner, action: "send", target: reader.actor });
}

/** @param {ContextMessage} message */
function source(message) {
  shape(message, "run task attempt id kind");
  for (const value of [message.run, message.task, message.attempt, message.id]) id(value);
  if (!["note", "question", "pending", "answer", "result", "tool"].includes(message.kind)) {
    throw new TypeError("Invalid context reference");
  }
  return canonical(message);
}

/** @param {ContextVisibility} access @param {Identity} owner @param {ContextAuthority} auth */
function audience(access, owner, auth) {
  if (access === "private") return;
  shape(access, "readers purposes editors");
  if (!Array.isArray(access.readers) || !access.readers.length ||
      !Array.isArray(access.purposes) || !access.purposes.length || access.purposes.some(p => !purposes.includes(p)) ||
      (access.editors !== undefined && !Array.isArray(access.editors))) throw new TypeError("Invalid context audience");
  uniqueIds(access.purposes);
  uniqueIds(access.readers.map(person => person.actor));
  uniqueIds((access.editors ?? []).map(person => person.actor));
  if (auth.space.kind === "user" || !access.readers.every(person => shared(owner, person, auth.roster))) fail("denied");
  for (const person of access.editors ?? []) {
    if (!access.purposes.includes("work") || !access.readers.some(reader => canonical(reader) === canonical(person)) ||
        !checkAccess(auth.roster, { ...person, action: "send", target: owner.actor })) fail("denied");
  }
}

/** @param {Connection} db @param {ContextSpace} binding @param {() => ContextAuthority} current
 * @returns {ContextStore} */
export function openContext(db, binding, current) {
  const area = canonical(binding);
  /** @type {ContextSpace} */
  const space = JSON.parse(area);
  shape(space, "scope kind id");
  id(space.scope);
  id(space.id);
  if (!["user", "team", "project", "run"].includes(space.kind) || typeof current !== "function") {
    throw new TypeError("Invalid context binding");
  }
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_context_rosters (
    scope TEXT PRIMARY KEY, revision INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_context_versions (
    area TEXT NOT NULL, name TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY(area, name, revision)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_context_forks (
    area TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(area, id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_context_outputs (
    stream TEXT PRIMARY KEY, spec TEXT NOT NULL, data TEXT NOT NULL
  ) STRICT`);
  const latest = db.prepare(`SELECT data FROM agentkernel_context_versions
    WHERE area=? AND name=? ORDER BY revision DESC LIMIT 1`);
  const scope = canonical(space.scope);
  const minimum = db.prepare("SELECT revision FROM agentkernel_context_rosters WHERE scope=?");
  const remember = db.prepare(`INSERT INTO agentkernel_context_rosters VALUES (?,?)
    ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision WHERE revision<excluded.revision`);
  const at = db.prepare("SELECT data FROM agentkernel_context_versions WHERE area=? AND name=? AND revision=?");
  const keys = db.prepare("SELECT DISTINCT name FROM agentkernel_context_versions WHERE area=? ORDER BY name");
  const insert = db.prepare("INSERT INTO agentkernel_context_versions VALUES (?,?,?,?)");
  const saved = db.prepare("SELECT data FROM agentkernel_context_forks WHERE area=? AND id=?");
  const freeze = db.prepare("INSERT INTO agentkernel_context_forks VALUES (?,?,?)");
  const loadOutput = db.prepare("SELECT spec, data FROM agentkernel_context_outputs WHERE stream=?");
  const saveOutput = db.prepare(`INSERT INTO agentkernel_context_outputs VALUES (?,?,?)
    ON CONFLICT(stream) DO UPDATE SET data=excluded.data`);

  /** @param {boolean} [write] @param {string} [fork] */
  function authority(write = false, fork) {
    const auth = current();
    if (!auth || auth.authorized !== true || canonical(auth.space) !== area || auth.roster?.scope !== space.scope ||
        !live(auth.identity, auth.roster) || !purposes.includes(auth.purpose) ||
        (space.kind === "user" && auth.identity.actor !== space.id) ||
        (write && (auth.purpose !== "work" || auth.write !== true))) fail("denied");
    if (auth.maxBytes !== undefined) ordinal(auth.maxBytes);
    if (auth.purpose !== "work" && (!Array.isArray(auth.visible) ||
        (auth.fork !== undefined && auth.fork !== fork))) fail("denied");
    const revision = ordinal(auth.roster.revision, 0);
    if (Number(minimum.get(scope)?.revision ?? 0) > revision) fail("stale");
    if (write) remember.run(scope, revision);
    return auth;
  }

  /** @param {string} name @param {number} [revision] @returns {Revision | undefined} */
  function load(name, revision) {
    id(name);
    const key = canonical(name);
    const row = revision === undefined ? latest.get(area, key) : at.get(area, key, String(ordinal(revision)));
    return row && JSON.parse(String(row.data));
  }

  /** @param {string} key @param {number} revision @returns {ContextRef} */
  function reference(key, revision) {
    return { space: { ...space }, key, revision };
  }

  /** @param {Revision | undefined} row @param {Identity} recipient @param {ContextPurpose} purpose @param {Roster} roster */
  function visible(row, recipient, purpose, roster) {
    if (!row?.item) return false;
    if (purpose === "work" && canonical(row.owner) === canonical(recipient)) return true;
    const grant = row.visibility;
    return grant !== "private" && grant.purposes.includes(purpose) &&
      grant.readers.some(r => canonical(r) === canonical(recipient)) && shared(row.owner, recipient, roster);
  }

  /** @param {ContextAuthority} auth @param {ContextRef} ref */
  function allowed(auth, ref) {
    return auth.purpose === "work" || auth.visible.some(r => canonical(r) === canonical(ref));
  }

  /** @param {ContextAuthority} auth @param {Revision | undefined} head @param {number} expected */
  function compare(auth, head, expected) {
    if (head && canonical(head.owner) !== canonical(auth.identity)) {
      const grant = head.visibility;
      if (!visible(head, auth.identity, "work", auth.roster) || grant === "private" ||
          !grant.editors?.some(person => canonical(person) === canonical(auth.identity)) ||
          !checkAccess(auth.roster, { ...auth.identity, action: "send", target: head.owner.actor })) fail("denied");
    }
    if (ordinal(expected, 0) !== (head?.revision ?? 0)) fail("conflict");
  }

  /** @param {ContextAuthority} auth @param {string} key @param {number} expected
   * @param {(Omit<ContextEntry, "kind"> & { kind: ContextItem["kind"] }) | null} entry */
  function update(auth, key, expected, entry) {
    const head = load(key);
    compare(auth, head, expected);
    const owner = head?.owner ?? auth.identity;
    const visibility = entry ? entry.visibility : "private";
    if (canonical(owner) !== canonical(auth.identity) &&
        (!entry || canonical(visibility) !== canonical(head?.visibility) || head?.item?.kind !== entry.kind)) fail("denied");
    if (!entry && !head?.item) fail("conflict");
    if (head?.item?.kind === "output" && entry && entry.kind !== "output") fail("conflict");
    audience(visibility, owner, auth);
    const messages = entry?.messages ?? [];
    if (!Array.isArray(messages)) throw new TypeError("Invalid message references");
    uniqueIds(messages.map(source));
    if (space.kind === "run" && messages.some(msg => msg.run !== space.id)) fail("denied");
    if ((entry?.kind === "message" || entry?.kind === "pending") && !messages.length) {
      throw new TypeError("Missing source message");
    }
    const revision = ordinal(expected + 1);
    const ref = reference(key, revision);
    const since = head?.item && canonical(head.visibility) === canonical(visibility) ? head.since : revision;
    const item = entry ? { ...ref, kind: entry.kind, value: entry.value, messages } : null;
    insert.run(area, canonical(key), revision, canonical({ owner, revision, since, visibility, item }));
    return ref;
  }

  /** @param {ContextAuthority} auth @param {ContextSelection} selection @param {Identity} [recipient]
   * @param {boolean} [historical] @returns {ContextView} */
  function view(auth, selection, recipient = auth.identity, historical = false) {
    shape(selection, "purpose refs maxBytes");
    const { purpose, refs } = selection;
    if (!purposes.includes(purpose) || !Array.isArray(refs)) throw new TypeError("Invalid context selection");
    const limit = Math.min(ordinal(selection.maxBytes), auth.maxBytes ?? Infinity);
    uniqueIds(refs.map(ref => ref.key));
    /** @type {ContextItem[]} */
    const items = [];
    /** @type {ContextRef[]} */
    const omitted = [];
    const outstanding = new Map();
    const selected = refs.map(ref => {
      shape(ref, "space key revision");
      if (canonical(ref.space) !== area) fail("denied");
      const head = load(ref.key);
      const row = historical ? load(ref.key, ref.revision) : head;
      if (!row?.item || row.revision !== ref.revision || head?.since !== row.since ||
          !allowed(auth, ref) || !visible(row, recipient, purpose, auth.roster) ||
          !visible(row, auth.identity, auth.purpose, auth.roster)) fail("denied");
      for (const msg of row.item.messages) {
        if (msg.kind === "question" || msg.kind === "pending") outstanding.set(canonical(msg), msg);
      }
      return row.item;
    });
    const result = { purpose, items, omitted, outstanding: [...outstanding.values()] };
    let size = bytes({ ...result, omitted: refs });
    if (size > limit) fail("budget");
    for (const [i, item] of selected.entries()) {
      size += bytes(item) - bytes(refs[i]) + Number(i > 0) - Number(i + 1 < refs.length);
      if (size > limit) break;
      items.push(item);
    }
    for (let i = items.length; i < refs.length; i++) omitted.push(refs[i]);
    return result;
  }

  /** @param {ContextAuthority} auth @param {ContextOutput} output */
  function stream(auth, output) {
    const spec = canonical(output);
    shape(output, "key expected message parts fields");
    compare(auth, load(output.key), output.expected);
    ordinal(output.parts);
    const { fields, message } = output;
    if (space.kind === "run" && message.run !== space.id) fail("denied");
    if (!["result", "tool"].includes(message.kind) || !fields || typeof fields !== "object" ||
        Array.isArray(fields) || !Object.keys(fields).length ||
        !Object.values(fields).every(field => ["string", "number", "boolean"].includes(field))) {
      throw new TypeError("Invalid structured output");
    }
    const partition = canonical([area, auth.identity, source(message)]);
    const prior = loadOutput.get(partition);
    if (prior && prior.spec !== spec) fail("conflict");
    /** @type {{ through: number; text: string }} */
    const partial = prior ? JSON.parse(String(prior.data)) : { through: 0, text: "" };
    return { spec, partial, partition };
  }

  /** @param {ContextAuthority} auth @param {string} name */
  function get(auth, name) {
    const row = load(name);
    const item = row?.item;
    if (!item || !allowed(auth, reference(name, item.revision)) ||
        !visible(row, auth.identity, auth.purpose, auth.roster)) return;
    return item;
  }

  return {
    write(key, expected, entry) {
      canonical(entry);
      shape(entry, "kind value visibility messages");
      if (!kinds.includes(entry.kind)) throw new TypeError("Unknown context kind");
      return transaction(db, () => update(authority(true), key, expected, entry));
    },
    remove(ref) {
      if (canonical(ref.space) !== area) fail("denied");
      return transaction(db, () => update(authority(true), ref.key, ref.revision, null));
    },
    read(key) {
      return transaction(db, () => {
        const auth = authority();
        const item = get(auth, key);
        if (item && auth.maxBytes !== undefined && bytes(item) > auth.maxBytes) fail("budget");
        return item;
      });
    },
    search(text, limit) {
      id(text, "search text");
      ordinal(limit);
      return transaction(db, () => {
        const auth = authority();
        const found = [];
        for (const row of keys.all(area)) {
          const name = JSON.parse(String(row.name));
          const item = get(auth, name);
          if (item && canonical(item.value).includes(text)) found.push(reference(name, item.revision));
          if (found.length === limit) break;
        }
        return found;
      });
    },
    select(selection) {
      return transaction(db, () => {
        const auth = authority();
        if (selection.purpose !== auth.purpose) fail("denied");
        return view(auth, selection);
      });
    },
    fork(name, recipient, selection) {
      id(name);
      if (selection.purpose === "work") fail("denied");
      return transaction(db, () => {
        const auth = authority(true);
        if (!shared(auth.identity, recipient, auth.roster)) fail("denied");
        const key = canonical(name);
        const frozen = { ...selection, maxBytes: Math.min(ordinal(selection.maxBytes), auth.maxBytes ?? Infinity) };
        const data = canonical({ creator: auth.identity, recipient, selection: frozen });
        const prior = saved.get(area, key);
        if (prior && prior.data !== data) fail("conflict");
        view(auth, frozen, recipient, Boolean(prior));
        if (prior) return "duplicate";
        freeze.run(area, key, data);
        return "applied";
      });
    },
    snapshot(name) {
      id(name);
      return transaction(db, () => {
        const auth = authority(false, name);
        const row = saved.get(area, canonical(name));
        if (!row) fail("denied");
        const { creator, recipient, selection } = JSON.parse(String(row.data));
        if (canonical(auth.identity) !== canonical(recipient) || selection.purpose !== auth.purpose ||
            !shared(creator, recipient, auth.roster)) fail("denied");
        return view(auth, selection, recipient, true);
      });
    },
    append(output, sequence, text) {
      if (typeof text !== "string" || !text.length || ordinal(sequence) > output.parts) {
        throw new TypeError("Invalid stream fragment");
      }
      return transaction(db, () => {
        const auth = authority(true);
        const { spec, partial, partition } = stream(auth, output);
        const binding = { scope: space.scope, source: auth.identity.actor, partition, run: output.message.run,
          recipient: output.key, generation: Math.max(1, auth.identity.generation), protocol: /** @type {const} */ ("dense") };
        const result = openStream(db, binding).commit({ kind: "item", sequence, id: String(sequence), value: text },
          { principal: "@host", authorized: true, stream: binding }, item => {
            partial.through++;
            partial.text += String(item.value);
            return true;
          });
        if (result.outcome === "applied" || result.outcome === "buffered") {
          saveOutput.run(partition, spec, canonical(partial));
        }
        return result;
      });
    },
    partial(output) {
      return transaction(db, () => {
        const auth = authority();
        if (auth.purpose !== "work" || !auth.write) fail("denied");
        return stream(auth, output).partial;
      });
    },
    publish(output, visibility) {
      return transaction(db, () => {
        const auth = authority(true);
        const { partial } = stream(auth, output);
        if (partial.through !== output.parts) fail("incomplete");
        const value = JSON.parse(partial.text);
        if (!value || typeof value !== "object" || Array.isArray(value) ||
            Object.keys(value).length !== Object.keys(output.fields).length ||
            !Object.entries(output.fields).every(([k, t]) => Object.hasOwn(value, k) && typeof value[k] === t)) {
          throw new TypeError("Invalid output fields");
        }
        return update(auth, output.key, output.expected, {
          kind: "output", value, visibility, messages: [output.message],
        });
      });
    },
  };
}
