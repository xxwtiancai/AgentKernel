import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { canonical, createDomain, decide } from "agentkernel-scheduler/v2";
import { openStore, transaction } from "agentkernel-scheduler/sqlite";
import { openReports } from "../managed/review/server/reports.mjs";
import { nativeId } from "../managed/review/server/receipts/bridge.mjs";
import { openChannel, reviewFacts } from "../managed/review/server/review/channel.mjs";

export const hash = value => createHash("sha256").update(value).digest("hex");
const host = "@host";
function check(ok, code = "review_denied") {
  if (!ok) throw Object.assign(new Error("Review unavailable"), { code });
}
function principal(account) {
  check(account?.service === false && typeof account.id === "string" && account.id.trim() &&
    account.id !== host && account.permissions?.includes("workspace.write") &&
    account.permissions.includes("workspace.read"));
  return account.id;
}

export function openAdoption(directory, scope, agent, instance) {
  for (const field of [scope, agent, instance]) check(typeof field === "string" && field.trim());
  const db = new DatabaseSync(join(directory, "operations.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS local_review_policy(
      scope TEXT PRIMARY KEY, agent TEXT NOT NULL, instance TEXT NOT NULL,
      generation INTEGER NOT NULL, mode TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS local_review_jobs(
      scope TEXT NOT NULL, task TEXT NOT NULL, question TEXT UNIQUE NOT NULL, message TEXT UNIQUE,
      phase TEXT NOT NULL, item TEXT NOT NULL, PRIMARY KEY(scope,task)
    ) STRICT;`);
  const policy = db.prepare("SELECT * FROM local_review_policy WHERE scope=?");
  const current = () => {
    const binding = policy.get(scope);
    check(binding?.agent === agent && binding.instance === instance);
    return binding;
  };
  if (!policy.get(scope)) db.prepare("INSERT OR IGNORE INTO local_review_policy VALUES (?,?,?,0,'native')")
    .run(scope, agent, instance);
  current();
  const facts = actor => reviewFacts(actor, agent, instance);
  const state = openStore(db, scope);
  const reports = openReports(db, scope);
  const find = db.prepare("SELECT item FROM local_review_jobs WHERE scope=? AND task=?");
  const byMessage = db.prepare("SELECT item FROM local_review_jobs WHERE scope=? AND message=?");
  const save = db.prepare(`INSERT INTO local_review_jobs VALUES(?,?,?,?,?,?) ON CONFLICT(scope,task)
    DO UPDATE SET phase=excluded.phase, message=excluded.message, item=excluded.item`);
  function write(item) {
    save.run(scope, item.task, item.question, item.message ?? null, item.phase, canonical(item));
    return item;
  }
  function read(row) {
    check(row);
    return JSON.parse(row.item);
  }
  function owned(account, task) {
    const item = read(find.get(scope, task));
    check(item.owner === principal(account));
    return item;
  }
  function live(item) {
    const binding = current();
    check(binding.generation === item.generation && binding.mode === item.mode, "stale");
  }
  const event = (actor, id, fact) => ({ actor, schema: 2, scope, id, fact });
  const apply = (actor, id, fact) => state.apply(event(actor, id, fact), facts(actor));
  const changes = item => [
    event(item.owner, "submit-" + item.task,
      { kind: "submit", task: item.task, lane: item.task, to: agent, input: item.body, after: [] }),
    event(item.owner, "ask-" + item.task,
      { kind: "gate", task: item.task, epoch: 0, id: item.question, to: item.reviewer }),
  ];
  function project(item) {
    let view = createDomain(scope);
    const commands = changes(item);
    if (item.answer !== undefined) commands.push(event(item.reviewer, "resolve-" + item.task,
      { kind: "resolve", id: item.question, body: item.answer }));
    for (const command of commands) view = decide(view, command, facts(command.actor)).next;
    const result = decide(view, event(host, "inspect-" + item.task, { kind: "tick" }), facts(host));
    return result.actions.some(a => a.intent.kind === "start" && a.intent.task === item.task) ? "ready" : "waiting";
  }
  return {
    close() { state.close(); db.close(); },
    policy: current,
    switchMode(expected, mode) {
      return transaction(db, () => {
        const previous = current();
        check(["native", "managed", "shadow"].includes(mode));
        check(previous.generation === expected, "stale");
        check(!db.prepare(`SELECT 1 FROM local_review_jobs WHERE scope=?
          AND phase IN ('waiting','ready','claiming')`).get(scope), "drain_required");
        db.prepare("UPDATE local_review_policy SET generation=generation+1,mode=? WHERE scope=?").run(mode, scope);
        return current();
      });
    },
    submit(account, reviewer, key, bytes) {
      const owner = principal(account);
      const peer = principal(reviewer);
      check(owner !== peer && typeof key === "string" && key.trim() && bytes instanceof Uint8Array);
      const task = hash(canonical([scope, owner, key]));
      const artifact = hash(bytes);
      return transaction(db, () => {
        const prior = find.get(scope, task);
        if (prior) {
          const item = read(prior);
          check(item.artifact === artifact && item.reviewer === peer);
          return item;
        }
        const { generation, mode } = current();
        const question = hash(canonical([task, "review", artifact]));
        const item = { task, artifact, owner, reviewer: peer, question, mode, generation, phase: "waiting",
          body: "Report duplicate lines for the assigned document." };
        if (mode === "managed") for (const cmd of changes(item)) {
          check(state.apply(cmd, facts(cmd.actor)).outcome === "applied");
        }
        return write(item);
      });
    },
    compare(account, task) {
      const item = owned(account, task);
      live(item);
      check(item.mode === "shadow");
      return project(item);
    },
    answer(account, question, body) {
      return transaction(db, () => {
        const item = read(db.prepare("SELECT item FROM local_review_jobs WHERE scope=? AND question=?")
          .get(scope, question));
        check(principal(account) === item.reviewer && item.mode !== "managed" && typeof body === "string" && body.trim());
        if (item.answer !== undefined) return item.answer === body ? "duplicate" : "conflict";
        live(item);
        item.answer = body;
        write(item);
        return "applied";
      });
    },
    prepare(account, task, bytes) {
      const ticket = transaction(db, () => {
        const item = owned(account, task);
        live(item);
        check(item.artifact === hash(bytes) && ["ready", "waiting"].includes(item.phase));
        if (item.phase === "ready") return item;
        if (item.mode === "managed") {
          const binding = state.read();
          const gate = binding.gates.find(g => g.id === item.question && g.task === task && g.to === item.reviewer);
          if (!gate?.answer) return null;
          apply(host, "assign-" + task, { kind: "tick" });
          const start = state.read().graph.pending.find(a => a.intent.kind === "start" && a.intent.task === task);
          check(start?.state === "ready");
          item.action = start.id;
          item.attempt = start.intent.attempt;
          item.grant = start.intent.grant;
          item.message = nativeId(start.id);
        } else {
          if (!item.answer) return null;
          item.message = "l1-" + hash(canonical([task, item.generation]));
        }
        item.phase = "ready";
        return write(item);
      });
      if (!ticket) return null;
      if (ticket.mode === "managed") {
        const channel = openChannel(directory, scope);
        try {
          check(channel.prepare(ticket.action, ticket.owner, bytes).messageId === ticket.message);
        } finally { channel.close(); }
      }
      const path = join(directory, ticket.message);
      try { writeFileSync(path, bytes, { flag: "wx", mode: 0o600 }); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
      check(hash(readFileSync(path)) === ticket.artifact);
      if (ticket.mode === "shadow") return { ...ticket, preview: project(ticket) };
      return ticket;
    },
    claim(message, account, body) {
      return transaction(db, () => {
        const item = read(byMessage.get(scope, message));
        live(item);
        check(item.phase === "ready" && item.owner === principal(account) && item.body === body);
        check(hash(readFileSync(join(directory, item.message))) === item.artifact);
        item.phase = "claiming";
        return write(item);
      });
    },
    capture(message, result) {
      transaction(db, () => {
        const item = read(byMessage.get(scope, message));
        live(item);
        check(item.phase === "claiming" && result.message === message && result.artifact === item.artifact);
        const output = canonical(result.summary);
        if (item.mode === "managed") {
          const caller = { account: item.owner, agent, instance, epoch: 1, callId: result.call };
          const authority = facts(host);
          reports.accept({ ...caller, messageId: message, artifact: readFileSync(join(directory, message)) }, authority);
          check(apply(host, "accept-" + item.task,
            { kind: "receipt", action: item.action, evidence: "accepted" }).outcome === "applied");
          const report = { attempt: item.attempt, grant: item.grant, outcome: "succeeded", result: output };
          db.prepare("INSERT INTO review_inbox VALUES(?,?,?,?)")
            .run(scope, message, item.owner, canonical({ caller, report }));
          check(reports.preview({ ...caller, artifact: readFileSync(join(directory, message)) }, report,
            facts(agent)).outcome === "applied");
        }
        write({ ...item, phase: "captured", call: result.call, output });
      });
    },
    inspect: owned,
    next(account) {
      const owner = principal(account);
      return transaction(db, () => {
        const pending = db.prepare("SELECT item FROM local_review_jobs WHERE scope=? AND phase='settled' ORDER BY rowid")
          .all(scope).map(row => read(row)).find(item => item.mode !== "managed" && item.owner === owner && !item.acked);
        if (!pending) return null;
        if (!pending.notification) write(Object.assign(pending, { notification: hash(canonical([scope, pending.message])) }));
        return { id: pending.notification, task: pending.task, body: pending.output };
      });
    },
    ack(account, task, notification) {
      return transaction(db, () => {
        const item = owned(account, task);
        check(item.mode !== "managed" && item.notification && item.notification === notification);
        if (item.acked) return "duplicate";
        write({ ...item, acked: true });
        return "applied";
      });
    },
    collect(account, task) {
      return transaction(db, () => {
        const item = owned(account, task);
        check(item.phase === "captured" || item.phase === "settled");
        if (item.phase === "settled") return "duplicate";
        if (item.mode === "managed") {
          const result = state.read().graph.tasks.find(t => t.id === task);
          check(result?.status === "succeeded" && result.result === item.output);
          check(apply(host, "release-" + task, { kind: "release", grant: item.grant }).outcome === "applied");
        }
        write({ ...item, phase: "settled" });
        return "applied";
      });
    },
  };
}
