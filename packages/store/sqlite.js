import { DatabaseSync } from "node:sqlite";
import { canClaim, createDomain, decide } from "../core/domain.js";
import { canonical } from "../core/wire.js";
import { transaction } from "./transaction.js";
export { transaction };

function database(source, scope, mode) {
  const initial = createDomain(scope);
  const owned = typeof source === "string";
  const db = owned ? new DatabaseSync(source) : source;
  let closed = false;
  function close() {
    if (!closed && owned) db.close();
    closed = true;
  }
  try {
    if (owned) db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    if (mode === "team") db.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT");
    const journal = db.prepare("PRAGMA journal_mode").get().journal_mode;
    if (!["delete", "memory", "truncate", "persist"].includes(journal)) {
      throw new Error("Expected a verified rollback journal");
    }
    db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_v2 (
      scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL
    ) STRICT`);
    const read = db.prepare("SELECT revision, data FROM agentkernel_v2 WHERE scope = ?");
    const replace = db.prepare("UPDATE agentkernel_v2 SET revision = ?, data = ? WHERE scope = ? AND revision = ?");
    db.prepare("INSERT OR IGNORE INTO agentkernel_v2 VALUES (?, 0, ?)").run(scope,
      JSON.stringify({ format: 1, mode, domain: initial }));

    function load() {
      if (closed) throw new Error("Closed store");
      const row = read.get(scope);
      const state = JSON.parse(row.data);
      if (state.format !== 1 || state.mode !== mode || state.domain?.schema !== 2 ||
          state.domain.graph?.scope !== scope || state.domain.graph.revision !== row.revision) {
        throw new Error("Incompatible storage or domain");
      }
      return state;
    }

    function save(domain, local, expected) {
      if (closed) throw new Error("Closed store");
      const data = JSON.stringify({ format: 1, mode, domain, local });
      if (domain.graph.scope !== scope || domain.graph.revision <= expected ||
          Number(replace.run(domain.graph.revision, data, scope, expected).changes) !== 1) {
        throw Object.assign(new Error("Revision conflict"), { code: "conflict" });
      }
    }
    load();
    return { db, load, save, close };
  } catch (error) {
    close();
    throw error;
  }
}

export function openStore(source, scope) {
  const { db, load, save, close } = database(source, scope, "host");
  const read = () => load().domain;
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_late (
    scope TEXT NOT NULL, entry TEXT NOT NULL, PRIMARY KEY(scope, entry)
  ) STRICT`);
  const late = db.prepare("INSERT OR IGNORE INTO agentkernel_late VALUES (?, ?)");
  const entries = db.prepare("SELECT entry FROM agentkernel_late WHERE scope = ? ORDER BY rowid");

  function requireHost(facts, current) {
    if (facts.authorized !== true || facts.principal !== "@host" ||
        facts.generation !== current.generation || facts.mode !== "L2" ||
        (facts.roster && facts.roster.scope !== scope)) throw new Error("Host authority required");
  }

  function history(facts) {
    requireHost(facts, read());
    return entries.all(scope).map(row => JSON.parse(row.entry));
  }

  function apply(event, facts, expectedRevision) {
    return transaction(db, () => {
      const current = read();
      const decision = decide(current, event, facts);
      if (decision.outcome === "applied") {
        save(decision.next, undefined, expectedRevision ?? decision.expectedRevision);
      } else if (event.fact.kind === "report" && decision.outcome === "stale") {
        const { attempt, grant } = event.fact;
        const original = current.graph.attempts.find(a => a.id === attempt);
        const work = current.graph.tasks.find(t => t.id === original?.task);
        if (original?.stopRequested && work?.target === event.actor &&
            current.instances.some(i => i.attempt === attempt && i.grant === grant &&
              i.instance === facts.instance && i.generation === facts.memberGeneration)) {
          late.run(scope, canonical({ event, namespace: facts.namespace, instance: facts.instance }));
        }
      }
      return decision;
    });
  }

  function claim(id, facts) {
    if (db.isTransaction) throw new Error("Wait for the outermost commit");
    return transaction(db, () => {
      const current = read();
      const action = current.graph.pending.find(a => a.id === id);
      if (!action || !canClaim(current, action, facts)) return;
      const expected = current.graph.revision;
      action.state = "inflight";
      current.graph.revision++;
      save(current, undefined, expected);
      return action;
    });
  }
  function recover(facts) {
    return transaction(db, () => {
      const current = read();
      requireHost(facts, current);
      for (const action of current.graph.pending) {
        if (action.state !== "inflight" || action.intent.kind === "inspect") continue;
        apply({ schema: 2, scope, actor: "@host", id: canonical([action.id, current.graph.revision]),
          fact: { kind: "receipt", action: action.id, evidence: "unknown" } },
        { ...facts, namespace: "agentkernel.recovery" });
      }
      return read();
    });
  }
  return { read, apply, claim, recover, history, close };
}

export function sqlite(path) {
  if (typeof path !== "string" || !path || path === ":memory:") throw new TypeError("Expected a file path");
  return Object.freeze({
    open(scope) {
      const { db, load, save, close } = database(path, scope, "team");
      return { load, close, save: (domain, local, expected) =>
        transaction(db, () => save(domain, local, expected)) };
    },
  });
}
