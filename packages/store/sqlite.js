import { DatabaseSync } from "node:sqlite";
import { canClaim, createDomain, decide } from "../core/domain.js";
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

  function apply(event, facts, expectedRevision) {
    return transaction(db, () => {
      const current = read();
      const decision = decide(current, event, facts);
      if (decision.outcome === "applied") {
        save(decision.next, undefined, expectedRevision ?? decision.expectedRevision);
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
  return { read, apply, claim, close };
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
