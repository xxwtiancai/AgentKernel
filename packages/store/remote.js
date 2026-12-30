/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { RemoteInbox } from "../agentkernel/remote.js" */
/** @import { EnvironmentKey, RemoteOperation, RemoteAuthority } from "../agentkernel/placement.js" */
import { createHash } from "node:crypto";
import { trackRemote } from "../core/placement.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "./migration.js";
import { transaction } from "./transaction.js";

/** @param {unknown} input */
function bytes(input) {
  if (!(input instanceof Uint8Array)) throw new TypeError("Expected a binary payload");
  return new Uint8Array(input);
}

/** @param {Uint8Array} input */
function digest(input) {
  return createHash("sha256").update(input).digest("hex");
}

/** @param {Connection} db @param {EnvironmentKey} target @param {() => RemoteAuthority} current
 * @returns {RemoteInbox} */
export function openRemoteInbox(db, target, current) {
  const endpoint = canonical(target);
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_remote_jobs (
    request TEXT PRIMARY KEY, binding TEXT UNIQUE NOT NULL, task TEXT UNIQUE NOT NULL,
    generation INTEGER NOT NULL, claimed INTEGER, running INTEGER NOT NULL DEFAULT 0, sequence INTEGER NOT NULL,
    input BLOB NOT NULL, result BLOB, digest TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_remote_fences (request TEXT PRIMARY KEY) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_remote_missing (
    request TEXT PRIMARY KEY, binding TEXT NOT NULL, generation INTEGER NOT NULL, sequence INTEGER NOT NULL
  ) STRICT`);
  const lookup = db.prepare("SELECT * FROM agentkernel_remote_jobs WHERE request=?");
  const missing = db.prepare("SELECT * FROM agentkernel_remote_missing WHERE request=?");
  const remember = db.prepare(`INSERT INTO agentkernel_remote_missing VALUES (?,?,?,?)
    ON CONFLICT(request) DO UPDATE SET generation=excluded.generation, sequence=excluded.sequence`);
  const forget = db.prepare("DELETE FROM agentkernel_remote_missing WHERE request=?");
  const fenced = db.prepare("SELECT 1 FROM agentkernel_remote_fences WHERE request=?");
  const fence = db.prepare("INSERT OR IGNORE INTO agentkernel_remote_fences VALUES (?)");
  const attach = db.prepare("UPDATE agentkernel_remote_jobs SET generation=?, sequence=sequence+1 WHERE request=?");
  const accept = db.prepare(`INSERT INTO agentkernel_remote_jobs(request,binding,task,generation,sequence,input)
    VALUES (?,?,lower(hex(randomblob(16))),?,?,?)`);
  const start = db.prepare(`UPDATE agentkernel_remote_jobs SET claimed=generation, sequence=sequence+1
    WHERE request=? AND claimed IS NULL AND result IS NULL`);
  const finish = db.prepare(`UPDATE agentkernel_remote_jobs SET result=?, digest=?, sequence=sequence+1
    WHERE request=? AND claimed=? AND result IS NULL`);

  /** @param {RemoteOperation} operation
   * @param {{issued?: number, expected?: number, rememberMissing?: boolean}} [check] */
  function authorize(operation, { issued, expected, rememberMissing } = {}) {
    const { key, operation: bound } = trackRemote(operation);
    const auth = current();
    const generation = auth.connectionGeneration;
    if (auth.authorized !== true || typeof auth.writerFenced !== "boolean" || canonical(bound.target) !== endpoint ||
        trackRemote(auth.operation).key !== key || !Number.isSafeInteger(generation) || generation < 1) {
      throw new Error("Unverified remote assignment");
    }
    if (expected !== undefined && generation !== expected) {
      throw Object.assign(new Error("Stale remote connection"), { code: "stale" });
    }
    const request = canonical([bound.scope, bound.principal, bound.requestId]);
    const job = lookup.get(request);
    const previous = job ?? missing.get(request);
    let sequence = 1;
    if (previous) {
      if (previous.binding !== key) throw new Error("Remote operation conflict");
      if (typeof previous.sequence !== "number") throw new Error("Invalid remote sequence");
      if (typeof previous.generation !== "number" || (issued === undefined
        ? previous.generation > generation : previous.claimed !== issued || generation < issued)) {
        throw Object.assign(new Error("Stale remote connection"), { code: "stale" });
      }
      if (!job) {
        sequence = previous.sequence + Number(previous.generation < generation);
      } else if (issued === undefined) {
        const revoked = auth.writerFenced && previous.claimed !== null && previous.result === null &&
          Number(fence.run(request).changes) === 1;
        if (previous.generation < generation || revoked) attach.run(generation, request);
      }
    }
    if (rememberMissing && !job && previous?.generation !== generation) {
      remember.run(request, key, generation, sequence);
    }
    return { key, request, generation, row: job && lookup.get(request), bound, sequence,
      blocked: auth.writerFenced || !!fenced.get(request) };
  }

  /** @param {RemoteOperation} operation @param {string} task @param {number} [issued] */
  function writer(operation, task, issued) {
    const { request, row, generation, blocked } = authorize(operation, { issued });
    const owner = issued ?? generation;
    if (blocked || !row || row.task !== task || row.claimed !== owner) throw new Error("Stale remote writer");
    return { request, row, owner };
  }

  /** @param {RemoteOperation} operation @param {string} task @param {number} [issued] */
  function started(operation, task, issued) {
    return transaction(db, () => {
      const { request, row } = writer(operation, task, issued);
      if (row.result !== null || row.running === 1) return false;
      db.prepare("UPDATE agentkernel_remote_jobs SET running=1, sequence=sequence+1 WHERE request=?").run(request);
      return true;
    });
  }

  /** @param {RemoteOperation} operation @param {string} task @param {Uint8Array} output @param {number} [issued]
   * @returns {"applied" | "duplicate"} */
  function complete(operation, task, output, issued) {
    const data = bytes(output);
    const hash = digest(data);
    return transaction(db, () => {
      const { request, row, owner } = writer(operation, task, issued);
      if (row.result !== null) {
        if (row.digest !== hash || digest(bytes(row.result)) !== hash) throw new Error("Conflicting remote result");
        return "duplicate";
      }
      if (Number(finish.run(data, hash, request, owner).changes) !== 1) throw new Error("Lost remote writer");
      return "applied";
    });
  }

  return {
    accept(operation, input, expected) {
      const data = bytes(input);
      return transaction(db, () => {
        const { key, request, generation, row, bound, sequence } = authorize(operation, { expected });
        if (digest(data) !== bound.inputDigest) throw new Error("Changed remote input");
        if (!row) {
          accept.run(request, key, generation, sequence + 1, data);
          forget.run(request);
        }
        const task = (row ?? lookup.get(request))?.task;
        if (typeof task !== "string") throw new Error("Missing remote task");
        return { task, duplicate: !!row };
      });
    },
    claim(operation, expected) {
      if (db.isTransaction) throw new Error("Wait for the outermost remote commit");
      return transaction(db, () => {
        const { key, request, row, bound, generation, blocked } = authorize(operation, { expected, rememberMissing: true });
        if (!row || row.claimed !== null || blocked) return;
        const input = bytes(row.input);
        const task = row.task;
        if (digest(input) !== bound.inputDigest || typeof task !== "string") throw new Error("Corrupt remote task");
        if (Number(start.run(request).changes) !== 1) throw new Error("Lost remote assignment");
        // Only the original in-process worker retains these operations across a reconnect.
        const work = { key, task, input,
          started: () => started(bound, task, generation),
          complete: (/** @type {Uint8Array} */ output) => complete(bound, task, output, generation) };
        return Object.defineProperties(work, { started: { enumerable: false }, complete: { enumerable: false } });
      });
    },
    started: (operation, task) => started(operation, task),
    complete: (operation, task, output) => complete(operation, task, output),
    inspect(operation, expected) {
      return transaction(db, () => {
        const { row, key, generation, bound, blocked, sequence } = authorize(operation, { expected, rememberMissing: true });
        const base = { connectionGeneration: generation, key, target: bound.target, complete: true };
        if (!row) return { observation: { ...base, sequence, kind: "missing" } };
        if (typeof row.task !== "string" || typeof row.sequence !== "number") throw new Error("Invalid remote record");
        const receipt = { ...base, sequence: row.sequence, remoteTask: row.task };
        if (row.result === null) return { observation: {
          ...receipt, kind: "running", complete: row.running === 1 && !blocked,
        } };
        const output = bytes(row.result);
        const hash = digest(output);
        if (hash !== row.digest) throw new Error("Corrupt remote result");
        return { output, digest: hash, observation: { ...receipt, kind: "report",
          dispatch: { status: "completed", workerState: "succeeded", taskSettledHere: 1 } } };
      });
    },
  };
}
