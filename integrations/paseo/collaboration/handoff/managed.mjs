import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openStore, transaction } from "agentkernel-scheduler/sqlite";
import { canonical } from "agentkernel-scheduler/v2";
import { openReports } from "../managed/review/server/reports.mjs";
import { nativeId } from "../managed/review/server/receipts/bridge.mjs";
import { openChannel, reviewFacts } from "../managed/review/server/review/channel.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const host = "@host";

function check(ok) {
  if (!ok) throw Object.assign(new Error("Unavailable managed review"), { code: "REVIEW_REFUSED" });
}

function name(value) {
  check(typeof value === "string" && value.trim() && !value.includes("\0") && value.isWellFormed());
  return value;
}

function principal(account) {
  check(account?.service === false && Array.isArray(account.permissions) &&
    account.permissions.includes("workspace.write") && account.id !== host);
  return name(account.id);
}

function describe(ticket) {
  const { task, agent, instance, body, artifact } = ticket;
  check(artifact instanceof Uint8Array && artifact.length && name(body) === body.trim());
  return { task: name(task), agent: name(agent), instance: name(instance), input: hash(body), artifact: hash(artifact) };
}

export function openManaged(directory, scope) {
  name(scope);
  const channel = openChannel(directory, scope);
  const db = new DatabaseSync(join(directory, "operations.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS review_client_pairs (
      scope TEXT NOT NULL, message TEXT NOT NULL, binding TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(scope, message)
    ) STRICT`);
  const store = openStore(db, scope);
  const reports = openReports(db, scope);
  const list = db.prepare("SELECT binding FROM review_client_pairs WHERE scope=? ORDER BY rowid");
  const find = db.prepare("SELECT binding, sent FROM review_client_pairs WHERE scope=? AND message=?");
  const insert = db.prepare("INSERT INTO review_client_pairs(scope,message,binding) VALUES(?,?,?)");
  const mark = db.prepare("UPDATE review_client_pairs SET sent=1 WHERE scope=? AND message=? AND sent=0");
  const inbox = db.prepare("SELECT message, invocation FROM review_inbox WHERE scope=? AND message=?");
  const submit = db.prepare("INSERT INTO review_inbox(scope,message,owner,invocation) VALUES(?,?,?,?)");

  function apply(actor, key, fact, { agent, instance }) {
    return store.apply({ schema: 2, scope, id: key, actor, fact }, reviewFacts(actor, agent, instance));
  }

  function lookup(messageId) {
    const row = find.get(scope, name(messageId));
    check(row);
    return { ...JSON.parse(row.binding), sent: row.sent };
  }

  function owned(account, messageId) {
    const actor = principal(account);
    const row = lookup(messageId);
    const { graph } = store.read();
    const task = graph.tasks.find(t => t.id === row.task);
    check(task?.owner === actor && task.current === row.attempt);
    const result = graph.mail.find(m => m.kind === "result" && m.task === task.id && m.attempt === task.current);
    if (result) check(result.to === actor);
    return { row, task, graph, result };
  }

  function verify(row, ticket) {
    const expected = describe(ticket);
    check(Object.entries(expected).every(([k, v]) => row[k] === v));
    for (const field of ["action", "attempt", "grant", "messageId"]) check(row[field] === ticket[field]);
    const data = readFileSync(join(directory, row.messageId));
    check(hash(data) === row.artifact);
    return data;
  }

  function register(account, requests) {
    const origin = principal(account);
    check(Array.isArray(requests) && requests.length === 2);
    const entries = requests.map(request => {
      const successor = request.successor === undefined ? null : name(request.successor);
      check(successor !== origin && successor !== host);
      return { ...describe(request), origin, successor };
    });
    const [first, second] = entries;
    check(first.agent === second.agent && first.instance === second.instance &&
      first.task !== second.task && first.artifact !== second.artifact);
    const bindings = transaction(db, () => {
      const prior = list.all(scope).map(row => JSON.parse(row.binding));
      if (prior.length) {
        check(prior.length === 2);
        for (const [i, entry] of entries.entries()) {
          check(Object.entries(entry).every(([key, value]) => prior[i][key] === value));
          owned(account, prior[i].messageId);
        }
        return prior;
      }
      for (const { task, agent, body } of requests) {
        check(apply(origin, canonical(["pair.submit", task]), {
          kind: "submit", task, lane: task, to: agent, input: body, after: [],
        }, first).outcome === "applied");
      }
      const { actions } = apply(host, "pair.start", { kind: "tick" }, first);
      check(actions.length === 2);
      return entries.map(entry => {
        const action = actions.find(a => a.intent.kind === "start" && a.intent.task === entry.task);
        check(action && action.intent.target === entry.agent);
        const { attempt, grant } = action.intent;
        const row = { ...entry, action: action.id, messageId: nativeId(action.id), attempt, grant };
        insert.run(scope, row.messageId, canonical(row));
        return row;
      });
    });
    return bindings.map((row, i) => {
      const ticket = { ...requests[i], messageId: row.messageId, action: row.action,
        attempt: row.attempt, grant: row.grant };
      if (!lookup(row.messageId).sent) {
        const item = channel.prepare(row.action, origin, ticket.artifact);
        check(item.messageId === row.messageId && item.text === ticket.body);
        try {
          writeFileSync(join(directory, row.messageId), ticket.artifact, { flag: "wx", mode: 0o600 });
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
      }
      verify(row, ticket);
      return ticket;
    });
  }

  function claim(account, ticket) {
    const row = transaction(db, () => {
      const { row, task, graph } = owned(account, ticket.messageId);
      check(task.owner === row.origin);
      verify(row, ticket);
      if (!row.sent) {
        check(graph.pending.some(a => a.id === row.action && a.state === "ready"));
        check(mark.run(scope, row.messageId).changes === 1);
      }
      return row;
    });
    if (row.successor) channel.allowHandoff(row.task, 0, row.origin, row.successor);
    return row.sent ? "duplicate" : "applied";
  }

  function capture(ticket, identity, output, sender) {
    const { pid, session, turn, item, assistant } = identity;
    check(Number.isSafeInteger(pid) && pid > 0 &&
      [session, turn, item, assistant].every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)));
    const { messageId, agent, instance, attempt, grant } = ticket;
    return transaction(db, () => {
      const row = lookup(messageId);
      const artifact = verify(row, ticket);
      check(row.sent && sender.owner === row.origin && sender.agent === agent && sender.body === ticket.body &&
        Array.isArray(sender.ids) && sender.ids.length === 1 && sender.ids[0] === messageId &&
        identity.message === hash(messageId) && identity.input === row.input && identity.output === hash(name(output)));
      const authority = reviewFacts(host, agent, instance);
      const caller = { account: row.origin, agent, instance, epoch: authority.generation,
        callId: canonical([agent, pid, session, turn, item]) };
      const report = { attempt, grant, outcome: "succeeded", result: output };
      const proof = { pid, session, turn, item, assistant };
      const encoded = canonical({ caller, report, proof });
      const prior = inbox.get(scope, messageId);
      if (prior) {
        check(prior.invocation === encoded);
        return "duplicate";
      }
      const peer = list.all(scope).map(r => JSON.parse(r.binding)).find(r => r.messageId !== messageId);
      const other = inbox.get(scope, peer.messageId);
      if (other) {
        const previous = JSON.parse(other.invocation).proof;
        check(previous.pid === pid && previous.session === session && previous.turn !== turn &&
          previous.item !== item && previous.assistant !== assistant);
      }
      const action = store.read().graph.pending.find(a => a.id === row.action);
      check(action?.state === "inflight" && action.intent.attempt === attempt && action.intent.grant === grant);
      reports.accept({ ...caller, artifact, messageId }, authority);
      check(apply(host, canonical([row.action, "accepted"]),
        { kind: "receipt", action: row.action, evidence: "accepted" }, row).outcome === "applied");
      submit.run(scope, messageId, row.origin, encoded);
      return "applied";
    });
  }

  function release(account, messageId) {
    return transaction(db, () => {
      const { row, result } = owned(account, messageId);
      check(result && inbox.get(scope, messageId));
      const { outcome } = apply(host, canonical(["pair.release", messageId]),
        { kind: "release", grant: row.grant }, row);
      check(outcome === "applied" || outcome === "duplicate");
      return outcome;
    });
  }

  function inspect(account, messageId) {
    return transaction(db, () => {
      const { row, task, graph, result } = owned(account, messageId);
      const info = { task: task.id, owner: task.owner, epoch: task.epoch, artifact: row.artifact };
      if (!result) return { ...info, status: inbox.get(scope, messageId) ? "captured" : row.sent ? "inflight" : "queued" };
      const delivery = graph.pending.find(a => a.intent.kind === "deliver" && a.intent.message === result.id);
      check(result.delivery === "accepted" || result.delivery === "pending" &&
        ["ready", "inflight"].includes(delivery?.state));
      const status = result.delivery === "accepted" ? "accepted" : delivery.state === "inflight" ? "claimed" : "pending";
      return { ...info, status, notification: nativeId(result.id), result: result.body };
    });
  }

  return { register, claim, capture, release, inspect, close() {
    if (!db.isOpen) return;
    channel.close();
    store.close();
    db.close();
  } };
}
