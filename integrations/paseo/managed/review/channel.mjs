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
  db.exec(`CREATE TABLE IF NOT EXISTS review_transfers (
    scope TEXT NOT NULL, task TEXT NOT NULL, epoch INTEGER NOT NULL,
    owner TEXT NOT NULL, successor TEXT NOT NULL, PRIMARY KEY(scope, task, epoch)
  ) STRICT`);
  const permitted = db.prepare("SELECT owner, successor FROM review_transfers WHERE scope=? AND task=? AND epoch=?");
  const grant = db.prepare("INSERT INTO review_transfers VALUES (?, ?, ?, ?, ?)");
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
      if (!item) throw new Error("Unavailable review");
      const { caller, report } = JSON.parse(item.invocation);
      const state = store.read();
      const attempt = state.graph.attempts.find(turn => turn.id === report.attempt);
      const current = state.graph.tasks.find(task => task.id === attempt?.task);
      if (caller.account !== item.owner || current?.owner !== account || current.current !== report.attempt) {
        throw new Error("Unavailable review");
      }
      const binding = state.instances.find(i => i.attempt === report.attempt && i.grant === report.grant);
      if (!binding || binding.instance !== caller.instance || state.generation !== caller.epoch) {
        throw new Error("Stale review");
      }
      const auth = reviewFacts(caller.agent, caller.agent, binding.instance);
      auth.targets[account] = mailbox(account);
      return reports.report({ ...caller, artifact: artifact(message) }, report, auth).outcome;
    });
  }

  function allowHandoff(task, epoch, owner, successor) {
    transaction(db, () => {
      const row = store.read().graph.tasks.find(t => t.id === task);
      if (!row || row.owner !== owner || row.epoch !== epoch || typeof successor !== "string" ||
          !successor.trim() || successor === owner || successor === "@host") throw new Error("Invalid successor");
      const prior = permitted.get(scope, task, epoch);
      if (!prior) grant.run(scope, task, epoch, owner, successor);
      else if (prior.successor !== successor || prior.owner !== owner) throw new Error("Conflicting successor");
    });
  }

  function control(account, input) {
    return transaction(db, () => {
      const state = store.read();
      const { op, epoch } = input;
      const gate = op === "answer" ? state.gates.find(g => g.id === input.question && g.to === account) : null;
      const row = state.graph.tasks.find(t => t.id === (gate?.task ?? input.task));
      if (!row || (op === "answer" ? !gate : row.owner !== account)) throw new Error("Unavailable review");
      let fact;
      if (op === "answer") {
        fact = { kind: "resolve", id: input.question, body: input.body };
      } else if (op === "handoff") {
        const transfer = permitted.get(scope, row.id, epoch);
        if (transfer?.owner !== account) throw new Error("Unauthorized transfer");
        fact = { kind: "handoff", task: row.id, epoch, to: transfer.successor };
      } else if (op === "stop") {
        fact = { kind: "stop", task: row.id, epoch };
      } else throw new Error("Unknown control");
      const id = JSON.stringify(["review", op, row.id, input.question ?? epoch]);
      const turn = state.instances.find(t => t.attempt === row.current);
      const auth = reviewFacts(account, row.target, turn?.instance ?? row.target);
      return store.apply({ schema: 2, scope, actor: account, id, fact }, auth).outcome;
    });
  }

  function mailbox(account) {
    return { state: "idle", instance: account, caps: { routes: ["queue"], dedup: true, lookup: false, cancel: false } };
  }

  function recipient(account) {
    const auth = reviewFacts("@host", account, account);
    auth.targets[account] = mailbox(account);
    return auth;
  }

  function next(account) {
    const { graph } = store.read();
    for (const action of graph.pending) {
      const { intent } = action;
      if (intent.kind !== "deliver" || intent.target !== account || intent.route !== "queue") continue;
      const mail = graph.mail.find(m => m.id === intent.message);
      if (mail?.kind !== "result" || mail.to !== account || mail.delivery !== "pending") continue;
      if (action.state === "ready" && !store.claim(action.id, recipient(account))) return null;
      if (action.state !== "ready" && action.state !== "inflight") return null;
      return { id: nativeId(mail.id), task: mail.task, body: mail.body };
    }
    return null;
  }

  function ack(account, id) {
    return transaction(db, () => {
      const { graph } = store.read();
      const mail = graph.mail.find(m => m.kind === "result" && m.to === account && nativeId(m.id) === id);
      if (!mail) throw new Error("Unavailable notification");
      if (mail.delivery === "accepted") return "duplicate";
      const action = graph.pending.find(a => a.intent.kind === "deliver" && a.intent.target === account &&
        a.intent.message === mail.id && a.state === "inflight");
      if (!action) throw new Error("Unclaimed notification");
      return store.apply({ schema: 2, scope, actor: "@host", id: JSON.stringify(["ack", account, id]),
        fact: { kind: "receipt", action: action.id, evidence: "accepted" } }, recipient(account)).outcome;
    });
  }

  return { store, reports, prepare, verify, submission, admit, receive, collect, allowHandoff, control, next, ack,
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
