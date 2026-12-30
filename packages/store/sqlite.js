/** @import { Connection, DomainStore, SQLiteOptions } from "../agentkernel/sqlite.js" */
/** @import { Domain, DomainEvent, Facts } from "../agentkernel/domain.js" */
/** @import { Checkpoint, Journal, Storage } from "../runtime/checkpoint.js" */
import { DatabaseSync } from "node:sqlite";
import { canClaim, createDomain, decide } from "../core/domain.js";
import { id } from "../core/graph.js";
import { canonical, decodeEvent } from "../core/wire.js";
import { transaction } from "./transaction.js";
export { transaction };

/** @param {string | Connection} source @param {string} scope @param {"host" | "team"} mode
 * @param {SQLiteOptions["pool"]} [pool] */
function database(source, scope, mode, pool) {
  const initial = createDomain(scope);
  const header = pool ? { format: 2, mode, pool: pool.id } : { format: 1, mode };
  const owned = typeof source === "string";
  const db = owned ? new DatabaseSync(source) : source;
  let closed = false;
  function close() {
    if (!closed && owned && db instanceof DatabaseSync) db.close();
    closed = true;
  }
  try {
    if (owned) db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    if (mode === "team") db.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT");
    const journal = db.prepare("PRAGMA journal_mode").get()?.journal_mode;
    if (typeof journal !== "string" || !["delete", "memory", "truncate", "persist"].includes(journal)) {
      throw new Error("Expected a verified rollback journal");
    }
    db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_v2 (
      scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL
    ) STRICT`);
    const read = db.prepare("SELECT revision, data FROM agentkernel_v2 WHERE scope = ?");
    const replace = db.prepare("UPDATE agentkernel_v2 SET revision = ?, data = ? WHERE scope = ? AND revision = ?");
    const create = db.prepare("INSERT OR IGNORE INTO agentkernel_v2 VALUES (?, 0, ?)");

    /** @returns {ReturnType<Journal["load"]>} */
    function load() {
      if (closed) throw new Error("Closed store");
      const row = read.get(scope);
      if (!row || typeof row.data !== "string" ||
          typeof row.revision !== "number" || !Number.isSafeInteger(row.revision)) {
        throw new Error("Missing or invalid stored revision");
      }
      /** @type {{ format: number; mode: string; domain: Domain; local?: Checkpoint; pool?: string }} */
      const state = JSON.parse(row.data);
      if (state?.pool !== pool?.id) throw new Error("Scope already bound to another pool");
      if (state?.format !== header.format || state.mode !== mode || state.domain?.schema !== 2 ||
          state.domain.graph?.schema !== 1 || state.domain.graph.scope !== scope ||
          state.domain.graph.revision !== row.revision || state.domain.graph.revision < 0) {
        throw new Error("Incompatible storage or domain");
      }
      return state;
    }

    /** @param {Domain} domain @param {Checkpoint | undefined} local @param {number} expected */
    function save(domain, local, expected) {
      if (closed) throw new Error("Closed store");
      const data = JSON.stringify({ ...header, domain, local });
      if (domain.graph.scope !== scope || domain.graph.revision <= expected ||
          Number(replace.run(domain.graph.revision, data, scope, expected).changes) !== 1) {
        throw Object.assign(new Error("Revision conflict"), { code: "conflict" });
      }
    }
    const initialData = JSON.stringify({ ...header, domain: initial });
    if (pool) {
      transaction(db, () => {
        db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_pools (
          id TEXT PRIMARY KEY, capacity INTEGER NOT NULL CHECK (capacity >= 0),
          occupied INTEGER NOT NULL DEFAULT 0 CHECK (occupied BETWEEN 0 AND capacity)
        ) STRICT`);
        if (Number(create.run(scope, initialData).changes) === 1) {
          db.prepare("INSERT OR IGNORE INTO agentkernel_pools(id, capacity) VALUES (?, ?)").run(pool.id, pool.capacity);
        }
        load();
        if (db.prepare("SELECT capacity FROM agentkernel_pools WHERE id=?").get(pool.id)?.capacity !== pool.capacity) {
          throw new Error("Pool capacity mismatch");
        }
      });
    } else {
      create.run(scope, initialData);
      load();
    }
    return { db, load, save, close };
  } catch (error) {
    close();
    throw error;
  }
}

/** @param {Domain} domain */
function held(domain) {
  return domain.graph.attempts.filter(a => a.grant).length;
}

/** @param {string | Connection} source @param {string} scope @param {SQLiteOptions} [options]
 * @returns {DomainStore} */
export function openStore(source, scope, options) {
  const pool = options?.pool === undefined ? undefined : { ...options.pool };
  if (pool) {
    id(pool.id, "pool id");
    if (pool.id.includes("\0") || /[\ud800-\udfff]/u.test(pool.id)) throw new TypeError("Invalid pool id");
    if (!Number.isSafeInteger(pool.capacity) || pool.capacity < 0) throw new TypeError("Invalid pool capacity");
  }
  const { db, load, save, close } = database(source, scope, "host", pool);
  const read = () => load().domain;
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_late (
    scope TEXT NOT NULL, entry TEXT NOT NULL, PRIMARY KEY(scope, entry)
  ) STRICT`);
  const late = db.prepare("INSERT OR IGNORE INTO agentkernel_late VALUES (?, ?)");
  const entries = db.prepare("SELECT entry FROM agentkernel_late WHERE scope = ? ORDER BY rowid");

  /** @param {Facts} facts @param {Domain} current */
  function requireHost(facts, current) {
    if (facts.authorized !== true || facts.principal !== "@host" ||
        facts.generation !== current.generation || facts.mode !== "L2" ||
        (facts.roster && facts.roster.scope !== scope)) throw new Error("Host authority required");
  }

  /** @param {Facts} facts */
  function history(facts) {
    requireHost(facts, read());
    return entries.all(scope).map(row => {
      if (typeof row.entry !== "string") throw new Error("Invalid history row");
      /** @type {{ event: unknown; namespace: unknown; instance: unknown }} */
      const entry = JSON.parse(row.entry);
      if (typeof entry?.namespace !== "string" || typeof entry.instance !== "string") {
        throw new Error("Missing report identity");
      }
      const event = decodeEvent(entry.event);
      if (event.scope !== scope || event.fact.kind !== "report") throw new Error("Invalid late report");
      return { event, namespace: entry.namespace, instance: entry.instance };
    });
  }

  /** @param {DomainEvent} event @param {Facts} facts @param {number} [expectedRevision] */
  function apply(event, facts, expectedRevision) {
    return transaction(db, () => {
      const current = read();
      const occupied = pool ? held(current) : 0;
      if (pool && event.fact.kind === "tick") {
        const row = db.prepare("SELECT occupied, capacity FROM agentkernel_pools WHERE id=?").get(pool.id);
        const used = row?.occupied;
        if (row?.capacity !== pool.capacity || typeof used !== "number" ||
            !Number.isSafeInteger(used) || used < occupied || used > pool.capacity) {
          throw new Error("Invalid pool occupancy");
        }
        if (!Number.isSafeInteger(facts.capacity) || facts.capacity < 0) throw new RangeError("Invalid capacity");
        facts = { ...facts, capacity: Math.min(facts.capacity, pool.capacity - used + occupied) };
      }
      const decision = decide(current, event, facts);
      if (decision.outcome === "applied") {
        const delta = pool ? held(decision.next) - occupied : 0;
        if (pool && delta) {
          const updated = db.prepare(`UPDATE agentkernel_pools SET occupied=occupied+?
            WHERE id=? AND capacity=? AND occupied+? BETWEEN 0 AND capacity`).run(delta, pool.id, pool.capacity, delta);
          if (Number(updated.changes) !== 1) throw new Error("Invalid pool reservation");
        }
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

  /** @param {string} id @param {Facts} facts */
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

  /** @param {Facts} facts */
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
  /** @type {DomainStore["unresolved"]} */
  function unresolved(facts) {
    const current = read();
    requireHost(facts, current);
    return current.graph.pending.filter(a => a.state === "unknown" && a.intent.kind !== "inspect")
      .map(a => ({ action: a.id, target: a.intent.target, ...(a.guard && { task: a.guard.task }),
        reason: "unknown", next: "reconcile" }));
  }

  return { read, apply, claim, recover, history, unresolved, close };
}

/** @param {string} path @returns {Storage} */
export function sqlite(path) {
  if (typeof path !== "string" || !path || path === ":memory:") throw new TypeError("Expected a file path");
  /** @type {Storage} */
  const storage = {
    open(scope) {
      const { db, load, save, close } = database(path, scope, "team");
      return { load, close, save: (domain, local, expected) =>
        transaction(db, () => save(domain, local, expected)) };
    },
  };
  return Object.freeze(storage);
}
