import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { backupStore, migrateStore, openStore } from "agentkernel-scheduler/sqlite";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const root = process.env.CONSUMERS;
const installed = new URL("./node_modules/agentkernel-scheduler/", import.meta.url);
assert.equal(import.meta.resolve("agentkernel-scheduler/sqlite"), new URL("packages/store/sqlite.js", installed).href);
const version = JSON.parse(readFileSync(new URL("package.json", installed), "utf8")).version;
const mode = process.argv[2];
const input = JSON.parse(readFileSync(0, "utf8"));
const db = new DatabaseSync("host.sqlite");
db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
const scope = "invoice";
const task = "9007199254740993";
const host = "@host";
const targets = Object.fromEntries(["owner", "worker"].map(name => [name, { instance: name, state: "idle",
  caps: { routes: ["queue"], cancel: true, lookup: true, dedup: false } }]));
const facts = (generation, principal = host) => ({ generation, principal, instance: principal, targets,
  mode: "L2", authorized: true, policy: "v1", namespace: "shop", capacity: 1, nowMs: 1 });
const event = (id, actor, fact) => ({ schema: 2, id, actor, scope, fact });
const submit = event("submit", "owner", { kind: "submit", task, lane: "sales", to: "worker",
  input: "3 × 19", after: [] });
const tick = id => event(id, host, { kind: "tick" });
const append = (file, data) => appendFileSync(file, JSON.stringify(data) + "\n", { flush: true });
append("versions.jsonl", { pid: process.pid, mode, version });

function child(script, arg, data, kill = false) {
  const result = spawnSync(process.execPath, [join(root, script), arg], {
    encoding: "utf8", input: JSON.stringify(data), timeout: 20_000,
  });
  assert.ifError(result.error);
  if (kill) {
    assert.equal(result.signal, "SIGKILL", result.stderr);
    return { pid: result.pid, signal: result.signal };
  }
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function summary(store) {
  const { graph, generation } = store.read();
  return { generation, revision: graph.revision,
    tasks: graph.tasks.map(t => [t.id, t.owner, t.status]), waits: graph.tasks[0].waitsFor,
    pending: graph.pending.map(a => [a.id, a.state, a.intent.kind]) };
}

function apply(store, generation, command, outcome = "applied") {
  const decision = store.apply(command, facts(generation, command.actor));
  assert.equal(decision.outcome, outcome);
  if (outcome !== "applied") assert.deepEqual(decision.actions, []);
  return decision;
}

function send(store, generation, action, body) {
  const permit = store.claim(action.id, facts(generation));
  assert.equal(permit.state, "inflight");
  assert.deepEqual(permit.intent, action.intent);
  assert.equal(store.claim(action.id, facts(generation)), undefined);
  const { id, intent } = permit;
  const result = child("receiver.mjs", "receive", { id, intent, generation, body });
  assert.equal(result.id, id);
  const ack = event("ack-" + id, host, { kind: "receipt", action: id, evidence: "accepted" });
  apply(store, generation, ack);
  apply(store, generation, ack, "duplicate");
  append("confirmed.jsonl", { id, generation, kind: intent.kind, target: intent.target });
  return result.value;
}

function cutover(kind, interrupted) {
  const generation = kind === "upgrade" ? 1 : 2;
  const before = backupStore(db, scope, facts(generation));
  const command = { id: kind + "-invoice", kind, expected: before.watermark };
  const authority = { ...facts(generation), writersFenced: true };
  assert.throws(() => migrateStore(db, command, { ...authority, writersFenced: false }));
  if (interrupted) {
    const exit = child("current/consumer.mjs", "crash", { command, authority }, true);
    const marker = JSON.parse(readFileSync(kind + ".fault", "utf8"));
    assert.equal(marker.pid, exit.pid);
    const recovered = backupStore(db, scope, facts(generation));
    assert.deepEqual(recovered, before);
    append("interruptions.jsonl", { kind, ...exit, before: before.watermark.revision,
      after: marker.revision, reopened: recovered.watermark.revision });
  }
  const watermark = migrateStore(db, command, authority);
  assert.deepEqual(migrateStore(db, command, authority), watermark);
  assert.equal(watermark.revision, before.watermark.revision + 1);
  assert.equal(watermark.generation, generation + 1);
  return watermark;
}

function begin() {
  const old = openStore(db, scope);
  const start = apply(old, 1, submit);
  const [dispatch] = apply(old, 1, tick("dispatch")).actions;
  const question = send(old, 1, dispatch, old.read().graph.tasks[0].input);
  const { attempt, grant } = dispatch.intent;
  const ask = { kind: "question", to: "owner", id: "币种", body: question };
  const [pending] = apply(old, 1, event("park", "worker", { kind: "park", attempt, grant,
    open: [ask], waitFor: [{ kind: "question", id: ask.id }] })).actions;
  const original = summary(old);
  const watermark = child("current/consumer.mjs", "upgrade", input);
  assert.throws(() => old.claim(pending.id, facts(1)));
  assert.throws(() => openStore(db, scope));
  const next = child("current/consumer.mjs", "advance", {
    ...input, watermark, pending, attempt, originalDecision: start.decisionId,
  });
  assert.throws(() => old.claim(next.resume.id, facts(3)));
  old.close();
  const restored = child("previous/consumer.mjs", "finish", next);
  const reopened = child("current/consumer.mjs", "verify", {});
  return { original, upgraded: next.upgraded, resumeBeforeRollback: next.resumeBeforeRollback,
    restored: restored.before, final: restored.after, reopened };
}

function advance() {
  const { watermark, pending, attempt, originalDecision } = input;
  const store = openStore(db, scope, { watermark });
  const upgraded = summary(store);
  assert.equal(apply(store, 2, submit, "duplicate").decisionId, originalDecision);
  assert.deepEqual(store.read().graph.pending, [pending]);
  assert.equal(store.claim(pending.id, facts(1)), undefined);
  const body = send(store, 2, pending, store.read().graph.mail.find(m => m.id === pending.intent.message).body);
  const answer = event("answer", "owner", { kind: "post", mail: {
    kind: "answer", id: "reply", replyTo: "币种", task, attempt, from: "owner", to: "worker", body,
  } });
  const accepted = apply(store, 2, answer);
  const [resume] = apply(store, 2, tick("continue")).actions;
  assert.equal(resume.intent.attempt, attempt);
  assert.deepEqual(resume.intent.messageIds, ["reply"]);
  const resumeBeforeRollback = summary(store).pending;
  const latest = backupStore(db, scope, facts(2));
  assert.throws(() => migrateStore(db, { kind: "rollback", id: "stale", expected: watermark },
    { ...facts(2), writersFenced: true }), { code: "conflict" });
  assert.deepEqual(backupStore(db, scope, facts(2)), latest);
  const rolled = cutover("rollback", input.interrupted);
  assert.throws(() => store.claim(resume.id, facts(2)));
  store.close();
  return { upgraded, resumeBeforeRollback, rolled, answer, resume, decision: accepted.decisionId };
}

function result(store) {
  const { graph } = store.read();
  assert.equal(graph.attempts.filter(a => a.grant).length, 0);
  return { status: graph.tasks[0].status, result: graph.tasks[0].result, pending: graph.pending.length,
    mail: graph.mail.map(m => [m.kind, m.delivery]) };
}

function finish() {
  const { answer, resume, decision, rolled } = input;
  assert.deepEqual(backupStore(db, scope, facts(3)).watermark, rolled);
  const previous = openStore(db, scope);
  const before = summary(previous);
  assert.deepEqual(previous.read().graph.pending, [resume]);
  assert.equal(apply(previous, 3, answer, "duplicate").decisionId, decision);
  const changed = structuredClone(answer);
  changed.fact.mail.body = "USD";
  apply(previous, 3, changed, "conflict");
  assert.throws(() => previous.apply({ ...submit, schema: 99 }, facts(3, "owner")));
  assert.deepEqual(backupStore(db, scope, facts(3)).watermark, rolled);
  assert.equal(previous.claim(resume.id, facts(2)), undefined);
  const currency = previous.read().graph.mail.find(m => m.id === resume.intent.messageIds[0]).body;
  const invoice = send(previous, 3, resume, currency);
  const { attempt, grant } = resume.intent;
  const [notice] = apply(previous, 3, event("finished", "worker",
    { kind: "report", attempt, grant, outcome: "succeeded", result: invoice })).actions;
  apply(previous, 3, event("release", host, { kind: "release", grant }));
  const message = previous.read().graph.mail.find(m => m.id === notice.intent.message);
  send(previous, 3, notice, message.body);
  assert.equal(previous.claim(notice.id, facts(3)), undefined);
  return { before, after: result(previous) };
}

function main() {
  switch (mode) {
    case "begin": return begin();
    case "upgrade": return cutover("upgrade", input.interrupted);
    case "advance": return advance();
    case "finish": return finish();
    case "verify": return result(openStore(db, scope));
    case "crash":
      db.function("interrupt", revision => {
        writeFileSync(input.command.kind + ".fault", JSON.stringify({ revision, pid: process.pid }),
          { flag: "wx", flush: true });
        process.kill(process.pid, "SIGKILL");
      });
      db.exec(`CREATE TEMP TRIGGER interrupt_cutover AFTER UPDATE ON agentkernel_v2
        BEGIN SELECT interrupt(NEW.revision); END`);
      migrateStore(db, input.command, input.authority);
      throw new Error("Migration did not reach the interruption");
    default: throw new Error("Invalid consumer mode");
  }
}

try {
  process.stdout.write(JSON.stringify(main()));
} finally {
  db.close();
}
