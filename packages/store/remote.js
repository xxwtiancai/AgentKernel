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
  ) STRICT`);
  const lookup = db.prepare("SELECT * FROM agentkernel_remote_jobs WHERE request=?");
  const attach = db.prepare("UPDATE agentkernel_remote_jobs SET generation=?, sequence=sequence+1 WHERE request=?");
  const accept = db.prepare(`INSERT INTO agentkernel_remote_jobs(request,binding,task,generation,sequence,input)
    VALUES (?,?,lower(hex(randomblob(16))),?,2,?)`);
  const start = db.prepare(`UPDATE agentkernel_remote_jobs SET claimed=generation, sequence=sequence+1
    WHERE request=? AND claimed IS NULL AND result IS NULL`);
  const finish = db.prepare(`UPDATE agentkernel_remote_jobs SET result=?, digest=?, sequence=sequence+1
    WHERE request=? AND claimed=generation AND result IS NULL`);

  /** @param {RemoteOperation} operation */
  function authorize(operation) {
    const { key, operation: bound } = trackRemote(operation);
    const auth = current();
    const generation = auth.connectionGeneration;
    if (auth.authorized !== true || canonical(bound.target) !== endpoint ||
        trackRemote(auth.operation).key !== key || !Number.isSafeInteger(generation) || generation < 1) {
      throw new Error("Unverified remote assignment");
    }
    const request = canonical([bound.scope, bound.principal, bound.requestId]);
    const previous = lookup.get(request);
    if (previous) {
      if (previous.binding !== key) throw new Error("Remote operation conflict");
      if (typeof previous.generation !== "number" || previous.generation > generation) {
        throw new Error("Stale remote connection");
      }
      if (previous.generation < generation) attach.run(generation, request);
    }
    return { key, request, generation, row: previous && lookup.get(request), bound };
  }

  return {
    accept(operation, input) {
      const data = bytes(input);
      return transaction(db, () => {
        const { key, request, generation, row, bound } = authorize(operation);
        if (digest(data) !== bound.inputDigest) throw new Error("Changed remote input");
        if (!row) accept.run(request, key, generation, data);
        const task = (row ?? lookup.get(request))?.task;
        if (typeof task !== "string") throw new Error("Missing remote task");
        return { task, duplicate: !!row };
      });
    },
    claim(operation) {
      if (db.isTransaction) throw new Error("Wait for the outermost remote commit");
      return transaction(db, () => {
        const { key, request, row, bound } = authorize(operation);
        if (!row || row.claimed !== null) return;
        const input = bytes(row.input);
        if (digest(input) !== bound.inputDigest || typeof row.task !== "string") throw new Error("Corrupt remote task");
        if (Number(start.run(request).changes) !== 1) throw new Error("Lost remote assignment");
        return { key, task: row.task, input };
      });
    },
    started(operation, task) {
      return transaction(db, () => {
        const { request, row, generation } = authorize(operation);
        if (!row || row.task !== task || row.claimed !== generation) throw new Error("Stale remote writer");
        if (row.result !== null || row.running === 1) return false;
        db.prepare("UPDATE agentkernel_remote_jobs SET running=1, sequence=sequence+1 WHERE request=?").run(request);
        return true;
      });
    },
    complete(operation, task, output) {
      const data = bytes(output);
      const hash = digest(data);
      return transaction(db, () => {
        const { request, row, generation } = authorize(operation);
        if (!row || row.task !== task || row.claimed !== generation) throw new Error("Stale remote writer");
        if (row.result !== null) {
          if (row.digest !== hash || digest(bytes(row.result)) !== hash) throw new Error("Conflicting remote result");
          return "duplicate";
        }
        if (Number(finish.run(data, hash, request).changes) !== 1) throw new Error("Lost remote writer");
        return "applied";
      });
    },
    inspect(operation) {
      return transaction(db, () => {
        const { row, key, generation, bound } = authorize(operation);
        const base = { connectionGeneration: generation, key, target: bound.target, complete: true };
        if (!row) return { observation: { ...base, sequence: 1, kind: "missing" } };
        if (typeof row.task !== "string" || typeof row.sequence !== "number") throw new Error("Invalid remote record");
        const receipt = { ...base, sequence: row.sequence, remoteTask: row.task };
        if (row.result === null) return { observation: {
          ...receipt, kind: "running", complete: row.running === 1 && row.claimed === generation,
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
