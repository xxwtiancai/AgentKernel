/** @import { Domain, Facts } from "../agentkernel/domain.js" */
/** @import { StoreWatermark, StoreBackup, StoreMigration, MigrationAuthority } from "../agentkernel/migration.js" */
/** @import { Connection } from "../agentkernel/sqlite.js" */
import { createHash } from "node:crypto";
import { id, uniqueIds } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { lateKey, readLate } from "./late.js";
import { transaction } from "./transaction.js";

/** @typedef {{format: number; mode: "host"; domain: Domain; pool?: string}} HostSnapshot */

/** @param {Connection} db */
export function installSnapshots(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_v2 (
    scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL
  ) STRICT`);
}

/** @param {Connection} db */
export function installHistory(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_late (
    scope TEXT NOT NULL, entry TEXT NOT NULL, PRIMARY KEY(scope, entry)
  ) STRICT`);
}

/** @param {Connection} db */
export function checkJournal(db) {
  const journal = db.prepare("PRAGMA journal_mode").get()?.journal_mode;
  if (typeof journal !== "string" || !["delete", "memory", "truncate", "persist"].includes(journal)) {
    throw new Error("Expected a verified rollback journal");
  }
}

/** @returns {never} */
function conflict() {
  throw Object.assign(new Error("SQLite migration conflict"), { code: "conflict" });
}

/** @param {Facts} facts @param {string} scope @param {number} generation */
function authorize(facts, scope, generation) {
  id(scope, "scope");
  if (facts?.authorized !== true || facts.principal !== "@host" || facts.mode !== "L2" ||
      facts.generation !== generation || (facts.roster && facts.roster.scope !== scope)) {
    throw new Error("Host authority required");
  }
}

/** @param {object} record @param {string} allowed */
function known(record, allowed) {
  const keys = allowed.split(" ");
  if (Object.keys(record).some(key => !keys.includes(key))) throw new Error("Unsupported snapshot field");
}

/** @param {Domain} state */
export function compatible(state) {
  known(state, "schema generation graph endpoints rosterRevision owners recipients gates holds plans reviews instances receipts inbox subscriptions broadcasts approvals");
  const { graph } = state;
  known(graph, "schema scope revision tasks attempts mail pending lastLane laneOrder hostGrants");
  if (![graph.tasks, graph.attempts, graph.mail, graph.pending, state.endpoints, state.owners,
    state.recipients, state.gates, state.holds, state.plans, state.reviews, state.instances,
    state.receipts].every(Array.isArray)) throw new Error("Incomplete snapshot");
  uniqueIds(graph.tasks.map(t => t.id));
  uniqueIds(graph.attempts.map(a => a.id));
  uniqueIds(graph.mail.map(m => m.id));
  uniqueIds(graph.pending.map(a => a.id));
  uniqueIds(state.receipts.map(r => r.key));
  const actions = new Set(state.endpoints.map(e => e.action));
  if (actions.size !== graph.pending.length || state.endpoints.length !== actions.size) {
    throw new Error("Missing action endpoint");
  }
  for (const action of graph.pending) {
    known(action, "id state intent guard redeliveryUntilMs sendGeneration");
    if (!actions.has(action.id) || !["ready", "inflight", "unknown"].includes(action.state)) {
      throw new Error("Unrecognized action state");
    }
    const intent = action.intent;
    switch (intent.kind) {
      case "start":
      case "resume":
        known(intent, "kind task attempt grant target messageIds");
        break;
      case "deliver":
        known(intent, "kind message route target");
        if (!["queue", "wake", "steer"].includes(intent.route)) throw new Error("Unsupported route");
        break;
      case "cancel": known(intent, "kind attempt target"); break;
      case "inspect": known(intent, "kind original target"); break;
      default: throw new Error("Unsupported pending action");
    }
  }
  for (const step of state.plans) known(step, "task version requires invocation displayParent notBeforeMs");
  for (const task of graph.tasks) {
    known(task, "id lane owner epoch target input after waitsFor status current parentAttempt question notice dependencyFailed result");
    if (!["ready", "blocked", "active", "waiting", "stopping", "uncertain", "succeeded", "failed", "cancelled"].includes(task.status) ||
        task.waitsFor.some(wait => wait.kind !== "task" && wait.kind !== "question")) {
      throw new Error("Unsupported task state");
    }
  }
  for (const turn of graph.attempts) {
    known(turn, "id task phase grant turnGrant resumed session run stopRequested");
    if (!["dispatching", "running", "parked", "unknown", "ended"].includes(turn.phase)) {
      throw new Error("Unsupported execution state");
    }
  }
  for (const m of graph.mail) {
    if (!["note", "question", "answer", "result"].includes(m.kind) ||
        !["pending", "accepted", "unknown", "rejected", "suppressed"].includes(m.delivery)) {
      throw new Error("Unsupported mail");
    }
  }
}

/** @param {string} image */
const digest = image => createHash("sha256").update(image).digest("hex");

/** @param {HostSnapshot} saved @param {string[]} late @param {string} scope @returns {StoreBackup} */
function encode(saved, late, scope) {
  known(saved, "mode format pool domain");
  const { domain, format, pool } = saved;
  if (![1, 2, 3].includes(format) || saved.mode !== "host" ||
      (format === 1 && pool !== undefined) || (format === 2 && !pool) ||
      domain?.schema !== 2 || domain.graph?.schema !== 1 || domain.graph.scope !== scope ||
      !Number.isSafeInteger(domain.graph.revision) || domain.graph.revision < 0 ||
      !Number.isSafeInteger(domain.generation) || domain.generation < 1) throw new Error("Unsupported host snapshot");
  if (pool !== undefined) id(pool, "pool");
  compatible(domain);
  const keys = new Set(domain.receipts.map(r => r.key));
  for (const raw of late) {
    const entry = readLate(scope, raw);
    const key = lateKey(entry.event, entry.namespace);
    if (keys.has(key)) throw new Error("Conflicting late receipts");
    keys.add(key);
  }
  const image = canonical({ saved, late });
  return { image, watermark: { scope, generation: domain.generation, revision: domain.graph.revision, digest: digest(image) } };
}

/** @param {Connection} db @param {string} scope */
function capture(db, scope) {
  const row = db.prepare("SELECT revision, data FROM agentkernel_v2 WHERE scope=?").get(scope);
  if (!row || typeof row.data !== "string") throw new Error("Missing host snapshot");
  const late = db.prepare("SELECT entry FROM agentkernel_late WHERE scope=? ORDER BY rowid").all(scope).map(row => {
    if (typeof row.entry !== "string") throw new Error("Invalid history");
    return row.entry;
  });
  /** @type {HostSnapshot} */
  const saved = JSON.parse(row.data);
  const result = encode(saved, late, scope);
  if (result.watermark.revision !== row.revision) conflict();
  if (saved.pool) {
    const pool = db.prepare("SELECT capacity, occupied FROM agentkernel_pools WHERE id=?").get(saved.pool);
    const held = saved.domain.graph.attempts.filter(a => a.grant).length;
    if (!pool || typeof pool.occupied !== "number" || typeof pool.capacity !== "number" ||
        pool.occupied < held || pool.occupied > pool.capacity) throw new Error("Unverified shared capacity");
  }
  return result;
}

/** @param {Connection} db @param {string} scope @param {StoreWatermark} expected */
export function checkWatermark(db, scope, expected) {
  if (scope !== expected.scope || canonical(capture(db, scope).watermark) !== canonical(expected)) conflict();
}

/** @param {Connection} db @param {string} scope @param {Facts} facts @returns {StoreBackup} */
export function backupStore(db, scope, facts) {
  if (db.isTransaction) throw new Error("Export committed state only");
  authorize(facts, scope, facts.generation);
  db.exec("BEGIN");
  try {
    const result = capture(db, scope);
    authorize(facts, scope, result.watermark.generation);
    return result;
  } finally {
    db.exec("ROLLBACK");
  }
}

/** @param {Connection} db @param {StoreMigration} command @param {MigrationAuthority} authority
 * @returns {StoreWatermark} */
export function migrateStore(db, command, authority) {
  const { id: key, kind, expected } = command;
  id(key, "migration ID");
  const { scope, generation, revision } = expected;
  authorize(authority, scope, generation);
  if (authority.writersFenced !== true || db.isTransaction) throw new Error("Fence writers before cutover");
  if (!["upgrade", "rollback", "restore"].includes(kind)) throw new Error("Unknown migration");
  if (kind === "restore" && digest(command.image) !== expected.digest) conflict();
  checkJournal(db);
  return transaction(db, () => {
    db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_migrations (
      scope TEXT NOT NULL, operation TEXT NOT NULL, command TEXT NOT NULL, result TEXT NOT NULL,
      PRIMARY KEY(scope, operation)
    ) STRICT`);
    const request = canonical({ kind, expected });
    const prior = db.prepare("SELECT command, result FROM agentkernel_migrations WHERE scope=? AND operation=?").get(scope, key);
    if (prior) {
      if (prior.command !== request || typeof prior.result !== "string") conflict();
      return /** @type {StoreWatermark} */ (JSON.parse(prior.result));
    }
    let image;
    if (kind === "restore") {
      installSnapshots(db);
      installHistory(db);
      if (db.prepare("SELECT 1 FROM agentkernel_v2 WHERE scope=?").get(scope) ||
          db.prepare("SELECT 1 FROM agentkernel_late WHERE scope=?").get(scope)) conflict();
      image = command.image;
    } else {
      image = capture(db, scope).image;
    }
    /** @type {{ saved: HostSnapshot; late: string[] }} */
    const { saved, late } = JSON.parse(image);
    if (canonical(encode(saved, late, scope).watermark) !== canonical(expected)) conflict();
    if (kind === "restore" && saved.pool) throw new Error("Restore a shared pool as a complete database");
    if ((kind === "upgrade" && saved.format === 3) || (kind === "rollback" && saved.format !== 3)) conflict();
    if (generation === Number.MAX_SAFE_INTEGER || revision === Number.MAX_SAFE_INTEGER) {
      throw new RangeError("No migration generation available");
    }
    saved.format = kind === "rollback" ? (saved.pool ? 2 : 1) : 3;
    saved.domain.generation++;
    saved.domain.graph.revision++;
    const data = JSON.stringify(saved);
    if (kind === "restore") {
      db.prepare("INSERT INTO agentkernel_v2 VALUES (?, ?, ?)").run(scope, revision + 1, data);
      const insert = db.prepare("INSERT INTO agentkernel_late VALUES (?, ?)");
      for (const entry of late) insert.run(scope, entry);
    } else {
      const write = db.prepare("UPDATE agentkernel_v2 SET revision=?, data=? WHERE scope=? AND revision=?");
      if (Number(write.run(revision + 1, data, scope, revision).changes) !== 1) conflict();
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='agentkernel_projection'").get()) {
        db.prepare("UPDATE agentkernel_projection SET generation=? WHERE scope=? AND generation=? AND revision<=?")
          .run(generation + 1, scope, generation, revision);
      }
    }
    const result = capture(db, scope).watermark;
    db.prepare("INSERT INTO agentkernel_migrations VALUES (?, ?, ?, ?)").run(scope, key, request, canonical(result));
    return result;
  });
}
