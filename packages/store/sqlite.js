/** @import { Connection, DomainStore, SQLiteOptions } from "../agentkernel/sqlite.js" */
/** @import { Domain, DomainEvent, Facts } from "../agentkernel/domain.js" */
/** @import { Checkpoint, Journal, Storage } from "../runtime/checkpoint.js" */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { canClaim, createDomain } from "../core/domain.js";
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { decideWithLate, readLate } from "./late.js";
import { checkJournal, checkWatermark, compatible, installHistory, installSnapshots } from "./migration.js";
import { operationWrite } from "./operations.js";
import { transaction } from "./transaction.js";
export { transaction };
export { openProjection } from "./projection.js";
export { openStream } from "./stream.js";
export { backupStore, migrateStore } from "./migration.js";
export { openAllocator } from "./allocation.js";
export { openBudget } from "./budget.js";
export { openFlows } from "./flows.js";
export { runFlowPreflight } from "./flow-runner.js";
export { openTriggers } from "./triggers.js";
export { openGitHubInbox } from "./github.js";
export { openHandover } from "./handover.js";
export { openBoard } from "./board.js";
export { openContext } from "./context.js";
export { openCheckpoints } from "./checkpoints.js";
export { openNotifications } from "./notifications.js";
export { openOperations } from "./operations.js";
export { openForks } from "./forks.js";
export { openRemoteInbox } from "./remote.js";

/** @param {string | Connection} source @param {string} scope @param {"host" | "team"} mode
 * @param {SQLiteOptions["pool"]} [pool] @param {SQLiteOptions["watermark"]} [watermark]
 * @param {SQLiteOptions["getWatermark"]} [getWatermark] */
function database(source, scope, mode, pool, watermark, getWatermark) {
  const initial = createDomain(scope);
  const header = { format: watermark ? 3 : pool ? 2 : 1, mode, ...(pool && { pool: pool.id }) };
  /** @type {number | undefined} */
  let generation;
  /** @type {ReturnType<typeof writerHead> | undefined} */
  let head;
  const owned = typeof source === "string";
  const db = owned ? new DatabaseSync(source) : source;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    head?.close();
    if (owned && db instanceof DatabaseSync) db.close();
  }
  try {
    if (owned) db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    if (mode === "team") db.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT");
    checkJournal(db);
    installSnapshots(db);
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
      if (generation !== undefined && state.domain.generation !== generation) {
        throw new Error("SQLite writer generation changed");
      }
      generation = state.domain.generation;
      if (watermark) compatible(state.domain);
      return state;
    }

    /** @param {Domain} domain @param {Checkpoint | undefined} local @param {number} expected */
    function save(domain, local, expected) {
      if (closed) throw new Error("Closed store");
      if (watermark) compatible(domain);
      const data = JSON.stringify({ ...header, domain, local });
      if (domain.graph.scope !== scope || domain.graph.revision <= expected ||
          Number(replace.run(domain.graph.revision, data, scope, expected).changes) !== 1) {
        throw Object.assign(new Error("Revision conflict"), { code: "conflict" });
      }
    }
    const initialData = JSON.stringify({ ...header, domain: initial });
    if (watermark) {
      if (db.isTransaction) throw new Error("Open migrated scopes after commit");
      head = transaction(db, () => {
        checkWatermark(db, scope, watermark);
        load();
        if (pool && db.prepare("SELECT capacity FROM agentkernel_pools WHERE id=?").get(pool.id)?.capacity !== pool.capacity) {
          throw new Error("Pool capacity mismatch");
        }
        return writerHead(db, scope, watermark, getWatermark);
      });
    } else if (pool) {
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
    return { db, load, save, close, head };
  } catch (error) {
    close();
    throw error;
  }
}

/** @param {Domain} domain */
function held(domain) {
  return domain.graph.attempts.filter(a => a.grant).length;
}

/** @param {Connection} db @param {string} scope
 * @param {NonNullable<SQLiteOptions["watermark"]>} watermark
 * @param {SQLiteOptions["getWatermark"]} current */
function writerHead(db, scope, watermark, current) {
  // TEMP belongs to this connection. A host rollback undoes both the
  // snapshot and the remembered position, while a peer cannot rewind it.
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS agentkernel_writer_heads (
    writer INTEGER PRIMARY KEY, revision INTEGER NOT NULL, stamp TEXT NOT NULL
  ) STRICT`);
  const snapshot = db.prepare("SELECT revision, data FROM agentkernel_v2 WHERE scope=?");
  const history = db.prepare("SELECT entry FROM agentkernel_late WHERE scope=? ORDER BY rowid");
  const generation = watermark.generation;
  function position() {
    const row = snapshot.get(scope);
    if (!row || typeof row.data !== "string" || typeof row.revision !== "number" ||
        !Number.isSafeInteger(row.revision)) throw new Error("Missing writer head");
    const stamp = createHash("sha256").update(JSON.stringify([row.data, history.all(scope)])).digest("hex");
    return { revision: row.revision, stamp };
  }
  function verifyAuthority() {
    if (!current) return;
    const mark = current();
    if (!mark || mark.generation !== generation) throw new Error("Missing current writer authority");
    checkWatermark(db, scope, mark);
  }
  verifyAuthority();
  const initial = position();
  const token = db.prepare(`INSERT INTO temp.agentkernel_writer_heads(revision, stamp)
    VALUES (?, ?) RETURNING writer`).get(String(initial.revision), initial.stamp)?.writer;
  if (typeof token !== "number") throw new Error("Missing writer registration");
  const key = String(token);
  const read = db.prepare("SELECT revision, stamp FROM temp.agentkernel_writer_heads WHERE writer=?");
  const save = db.prepare("UPDATE temp.agentkernel_writer_heads SET revision=?, stamp=? WHERE writer=? AND stamp<>?");
  return {
    verify() {
      verifyAuthority();
      const prior = read.get(key);
      const actual = position();
      if (!prior || typeof prior.revision !== "number" || actual.revision < prior.revision ||
          (actual.stamp !== prior.stamp && (!current || actual.revision === prior.revision))) {
        throw Object.assign(new Error("SQLite writer position changed"), { code: "conflict" });
      }
    },
    advance() {
      const { revision, stamp } = position();
      save.run(revision, stamp, key, stamp);
    },
    close() {
      db.prepare("DELETE FROM temp.agentkernel_writer_heads WHERE writer=?").run(key);
    },
  };
}

/** @param {string | Connection} source @param {string} scope @param {SQLiteOptions} [options]
 * @returns {DomainStore & { [operationWrite]: <T>(write: () => T) => T }} */
export function openStore(source, scope, options) {
  const pool = options?.pool === undefined ? undefined : { ...options.pool };
  if (pool) {
    id(pool.id, "pool id");
    if (pool.id.includes("\0") || /[\ud800-\udfff]/u.test(pool.id)) throw new TypeError("Invalid pool id");
    if (!Number.isSafeInteger(pool.capacity) || pool.capacity < 0) throw new TypeError("Invalid pool capacity");
  }
  const watermark = options?.watermark;
  const current = options?.getWatermark;
  if (current !== undefined && (!watermark || typeof current !== "function")) {
    throw new TypeError("A live authority requires an initial watermark");
  }
  const { db, load, save, close, head } = database(source, scope, "host", pool, watermark, current);
  const read = () => load().domain;
  installHistory(db);
  db.exec("CREATE INDEX IF NOT EXISTS agentkernel_late_event ON agentkernel_late(scope, entry->'$.event.id')");
  const prior = db.prepare("SELECT entry FROM agentkernel_late WHERE scope=? AND entry->'$.event.id'=? ORDER BY rowid");
  const late = db.prepare("INSERT OR IGNORE INTO agentkernel_late VALUES (?, ?)");
  const entries = db.prepare("SELECT entry FROM agentkernel_late WHERE scope = ? ORDER BY rowid");

  /** @template T @param {() => T} write */
  function commit(write) {
    return transaction(db, () => {
      head?.verify();
      const result = write();
      head?.advance();
      return result;
    });
  }

  /** @param {Facts} facts @param {Domain} current */
  function requireHost(facts, current) {
    if (facts.authorized !== true || facts.principal !== "@host" ||
        facts.generation !== current.generation || facts.mode !== "L2" ||
        (facts.roster && facts.roster.scope !== scope)) throw new Error("Host authority required");
  }

  /** @param {Facts} facts */
  function history(facts) {
    requireHost(facts, read());
    return entries.all(scope).map(row => readLate(scope, row.entry));
  }

  /** @param {DomainEvent} event @param {Facts} facts @param {number} [expectedRevision] */
  function apply(event, facts, expectedRevision) {
    return commit(() => transition(event, facts, expectedRevision));
  }

  /** @param {DomainEvent} event @param {Facts} facts @param {number} [expectedRevision] */
  function transition(event, facts, expectedRevision) {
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
    const known = prior.all(scope, canonical(event.id));
    const { decision, late: entry } = decideWithLate(current, event, facts, known);
    if (decision.outcome === "applied") {
      const delta = pool ? held(decision.next) - occupied : 0;
      if (pool && delta) {
        const updated = db.prepare(`UPDATE agentkernel_pools SET occupied=occupied+?
          WHERE id=? AND capacity=? AND occupied+? BETWEEN 0 AND capacity`).run(delta, pool.id, pool.capacity, delta);
        if (Number(updated.changes) !== 1) throw new Error("Invalid pool reservation");
      }
      save(decision.next, undefined, expectedRevision ?? decision.expectedRevision);
    } else if (entry !== undefined) {
      late.run(scope, entry);
    }
    return decision;
  }

  /** @param {string} id @param {Facts} facts */
  function claim(id, facts) {
    if (db.isTransaction) throw new Error("Wait for the outermost commit");
    return commit(() => {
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
    return commit(() => {
      const current = read();
      requireHost(facts, current);
      for (const action of current.graph.pending) {
        if (action.state !== "inflight" || action.intent.kind === "inspect") continue;
        transition({ schema: 2, scope, actor: "@host", id: canonical([action.id, current.graph.revision]),
          fact: { kind: "receipt", action: action.id, evidence: "unknown",
            ...(action.sendGeneration !== undefined && { sendGeneration: action.sendGeneration }) } },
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

  return { read, apply, claim, recover, history, unresolved, close, [operationWrite]: commit };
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
