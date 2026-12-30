import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openStore, transaction } from "agentkernel-scheduler/sqlite";
import { openReports } from "../reports.mjs";
import { bindReceipts, nativeId } from "../receipts/bridge.mjs";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export function openChannel(directory, scope) {
  const db = new DatabaseSync(join(directory, "operations.sqlite"));
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
  const store = openStore(db, scope);
  const reports = openReports(db, scope);
  db.exec(`CREATE TABLE IF NOT EXISTS review_inbox (
    scope TEXT NOT NULL, message TEXT NOT NULL, owner TEXT NOT NULL, invocation TEXT NOT NULL,
    PRIMARY KEY(scope, message)
  ) STRICT`);
  const find = db.prepare("SELECT * FROM review_inbox WHERE scope=? AND message=?");
  const insert = db.prepare("INSERT INTO review_inbox VALUES (?, ?, ?, ?)");
  db.exec(`CREATE TABLE IF NOT EXISTS review_inputs (
    scope TEXT NOT NULL, message TEXT NOT NULL, owner TEXT NOT NULL, target TEXT NOT NULL,
    instruction TEXT NOT NULL, artifact TEXT NOT NULL, PRIMARY KEY(scope, message)
  ) STRICT`);
  const inputs = db.prepare("SELECT * FROM review_inputs WHERE scope=? AND message=?");
  const pin = db.prepare("INSERT OR IGNORE INTO review_inputs VALUES (?, ?, ?, ?, ?, ?)");
  function artifact(id) {
    if (!/^ak2-[a-f0-9]{64}$/.test(id)) throw new Error("Missing review reference");
    const bytes = readFileSync(join(directory, id));
    if (inputs.get(scope, id)?.artifact !== digest(bytes)) throw new Error("Wrong review artifact");
    return bytes;
  }

  function ready(action, account) {
    const item = bindReceipts(store).submission(action);
    if (!item || item.owner !== account) throw new Error("Unavailable review");
    return item;
  }

  function prepare(action, account, bytes) {
    if (!(bytes instanceof Uint8Array)) throw new TypeError("Expected artifact bytes");
    return transaction(db, () => {
      const item = ready(action, account);
      const { messageId, recipientId, text } = item;
      pin.run(scope, messageId, account, recipientId, digest(text), digest(bytes));
      if (inputs.get(scope, messageId)?.artifact !== digest(bytes)) throw new Error("Conflicting artifact");
      verify(messageId, account, recipientId, text);
      return item;
    });
  }

  function verify(message, owner, target, text) {
    const row = inputs.get(scope, message);
    if (!row || row.owner !== owner || row.target !== target || row.instruction !== digest(text)) {
      throw new Error("Unavailable review");
    }
    return true;
  }

  function submission(action, account) {
    const item = ready(action, account);
    verify(item.messageId, account, item.recipientId, item.text);
    artifact(item.messageId);
    return item;
  }

  function admit(batch, authority) {
    const account = batch.caller.account;
    const [id] = batch.messageIds;
    if (account.service || !account.permissions.includes("workspace.write")) return false;
    const pending = store.read().graph.pending.find(a => nativeId(a.id) === id);
    if (!pending) return false;
    verify(id, account.id, batch.recipientId, batch.prompt);
    const bytes = artifact(id);
    const bridge = bindReceipts(store, () => authority);
    if (!bridge.admit(batch)) return false;
    reports.reserve(pending.id, {
      account: account.id, source: "project", operation: pending.intent.task,
      epoch: authority.generation, artifact: bytes, body: batch.prompt,
    }, authority);
    return true;
  }

  function receive(source, authority) {
    return transaction(db, () => {
      const [message] = source.submitted;
      const proof = reports.bindCodex({ ...source, artifact: artifact(message) }, authority);
      if (proof.outcome !== "bound") return proof;
      const { artifact: bytes, ...caller } = proof.caller;
      const encoded = JSON.stringify({ caller, report: proof.report });
      const prior = find.get(scope, message);
      if (prior && (prior.owner !== source.account || prior.invocation !== encoded)) {
        throw new Error("Conflicting receipt");
      }
      if (!prior) insert.run(scope, message, source.account, encoded);
      return proof;
    });
  }

  function collect(message, account) {
    return transaction(db, () => {
      const item = find.get(scope, message);
      if (!item || item.owner !== account) throw new Error("Unavailable review");
      const { caller, report } = JSON.parse(item.invocation);
      const state = store.read();
      const binding = state.instances.find(i => i.attempt === report.attempt && i.grant === report.grant);
      if (!binding || binding.instance !== caller.instance || state.generation !== caller.epoch) {
        throw new Error("Stale review");
      }
      const auth = reviewFacts(caller.agent, caller.agent, binding.instance);
      return reports.report({ ...caller, artifact: artifact(message) }, report, auth).outcome;
    });
  }

  return { store, reports, prepare, verify, submission, admit, receive, collect,
    close() { store.close(); db.close(); } };
}

export function reviewFacts(principal, agent, instance) {
  return {
    mode: "L2", namespace: "paseo", principal, instance: principal === agent ? instance : principal,
    generation: 1, policy: "origin-1", capacity: 2, nowMs: Date.now(), authorized: true,
    targets: { [agent]: { state: "idle", instance,
      caps: { routes: [], lookup: false, dedup: false, cancel: true } } },
  };
}
