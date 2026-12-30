import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url);
const payload = (artifact, text = "review") => JSON.stringify({ text, artifact });
const report = (result, outcome = "succeeded") => ({ kind: "report", result, outcome });
const receipt = evidence => ({ kind: "receipt", evidence });
const park = item => ({ kind: "park", open: [item], waitFor: [{ kind: item.kind, id: item.id }] });
const ask = (id, to, followOwner = true) => park({ kind: "question", id, to, body: "OK?", followOwner });
const child = (id, after = []) => park({ kind: "task", id, after, input: payload(id), to: "W" });
const byId = (rows, id) => rows.find(row => row.id === id);
const turns = state => state.pending.filter(a => ["start", "resume"].includes(a.intent.kind));
const active = state => state.attempts.filter(a => a.grant);
const calls = file => readFileSync(file + ".jsonl", "utf8").trim().split("\n").map(line => JSON.parse(line));

function fixture(open, file, business, capacity = 0) {
  const targets = {};
  for (const name of ["A", "B", "W", "H"]) {
    targets[name] = { state: "idle", caps: { routes: ["queue"], lookup: true, dedup: true, cancel: true } };
  }
  const host = { capacity, nowMs: 0, owners: ["A", "B"], targets, admission: "kernel" };
  const options = {
    scope: "one-project",
    context: state => ({ ...host, eligible: state.tasks.map(t => t.id) }),
    async execute(action, state) {
      const { id, intent } = action;
      const item = byId(state.tasks, intent.task);
      const mail = byId(state.mail, intent.message);
      const input = item?.input;
      const messages = intent.messageIds?.map(mid => byId(state.mail, mid));
      appendFileSync(file + ".jsonl", JSON.stringify({ id, ...intent, input, mail, messages }) + "\n");
      return business(intent, state);
    },
  };
  let app = open(file, options);
  const send = (actor, fact, id = randomUUID()) => app.send(actor, id, fact);
  const read = () => app.read();
  const task = id => byId(read().tasks, id);
  const start = (task, owner = "A", after = [], to = "W") => send(owner, {
    kind: "submit", task, lane: owner, input: payload(task), to, after,
  });
  const note = (id, to = "W") => send("H", {
    kind: "post", mail: { kind: "note", id, from: "H", to, body: "unrelated" },
  });
  const answer = (from, id, taskId, replyTo, artifact = taskId, text = "confirmed", to = "W") => send(from, {
    kind: "post", mail: { kind: "answer", id, task: taskId, attempt: task(taskId).current,
      replyTo, from, to, body: payload(artifact, text) },
  }, id);
  const tick = (capacity = host.capacity, id) => {
    host.capacity = capacity;
    send("@host", { kind: "tick" }, id);
  };
  const action = (kind, subject) => {
    const found = read().pending.filter(({ intent }) =>
      intent.kind === kind && (subject === undefined || (intent.task ?? intent.message) === subject));
    assert.equal(found.length, 1, "one " + kind + " action for " + subject);
    return found[0];
  };
  const run = async (kind, subject) => {
    const a = action(kind, subject);
    assert.equal(await app.run(a.id), true);
    return a.intent;
  };
  return { host, targets, read, task, start, answer, note, tick, send, action, run,
    claim: id => app.run(id),
    reopen() {
      app.close();
      app = open(file, options);
    },
    close: () => app.close() };
}

export function checkHandoff(trace) {
  assert.deepEqual(trace.map(a => a.kind),
    ["start", "deliver", "start", "deliver", "deliver", "deliver", "resume", "deliver"]);
  const tasks = trace.filter(a => a.kind === "start" || a.kind === "resume");
  assert.deepEqual(tasks.map(a => [a.kind, a.task, a.target, a.input]), [
    ["start", "T1", "W", payload("T1")],
    ["start", "T2", "W", payload("T2")],
    ["resume", "T1", "W", payload("T1")],
  ]);
  const [first, second, again] = tasks;
  assert.ok(tasks.every(a => a.grant && a.attempt));
  assert.equal(new Set(tasks.map(a => a.grant)).size, 3);
  assert.equal(again.attempt, first.attempt);
  assert.notEqual(first.attempt, second.attempt);
  assert.deepEqual(again.messages.filter(m => m.kind === "answer").map(m => [m.id, m.replyTo, m.body]),
    [["answer", "Q1", payload("T1", "confirmed")]]);
  const sent = trace.filter(a => a.kind === "deliver");
  assert.deepEqual(sent.map(a => [a.target, a.mail.kind, a.mail.body]), [
    ["A", "question", "OK?"], ["A", "result", "R2"], ["W", "note", "unrelated"],
    ["B", "question", "OK?"], ["B", "result", "R1"],
  ]);
  assert.ok(trace.every(a => a.id));
  assert.equal(new Set(trace.map(a => a.id)).size, trace.length);
}

async function handoff(open, file) {
  const c = fixture(open, file, intent => {
    if (intent.kind === "deliver") return receipt("accepted");
    if (intent.kind === "start" && intent.task === "T1") return ask("Q1", "A");
    return report(intent.task === "T1" ? "R1" : "R2");
  });
  c.start("T1");
  c.start("T2");
  c.tick(1);
  assert.deepEqual(turns(c.read()).map(a => a.intent.task), ["T1"]);
  const first = await c.run("start", "T1");
  assert.equal(c.task("T1").status, "waiting");
  assert.deepEqual(active(c.read()).map(a => a.task), ["T2"]);
  await c.run("deliver", "Q1");
  await c.run("start", "T2");
  await c.run("deliver");
  assert.equal(c.task("T2").result, "R2");
  assert.equal(c.task("T1").status, "waiting");
  c.note("human");
  await c.run("deliver", "human");
  const transfer = { kind: "handoff", task: "T1", epoch: 0, to: "B" };
  assert.throws(() => c.send("A", { ...transfer, to: "H" }));
  assert.equal(c.task("T1").owner, "A");
  c.send("A", transfer);
  assert.equal(c.task("T1").owner, "B");
  assert.equal(c.task("T2").owner, "A");
  await c.run("deliver", "Q1");
  assert.throws(() => c.send("A", { kind: "stop", task: "T1", epoch: 1 }));
  assert.throws(() => c.answer("A", "old", "T1", "Q1"));
  c.answer("B", "answer", "T1", "Q1");
  c.answer("B", "answer", "T1", "Q1");
  assert.throws(() => c.answer("B", "answer", "T1", "Q1", "T1", "different"));
  assert.throws(() => c.answer("B", "conflict", "T1", "Q1", "T1", "different"));
  assert.equal(c.read().mail.filter(m => m.kind === "answer").length, 1);
  const back = c.action("resume", "T1");
  c.send("@host", { kind: "release", grant: first.grant });
  assert.deepEqual(active(c.read()).map(a => a.grant), [back.intent.grant]);
  await c.run("resume", "T1");
  assert.equal(c.task("T1").result, "R1");
  assert.equal(active(c.read()).length, 0);
  assert.equal(c.action("deliver").intent.target, "B");
}

async function recover(open, file, hold) {
  const c = fixture(open, file, () => receipt("accepted"), 1);
  try {
    assert.equal(c.task("T1").result, "R1");
    assert.equal(c.task("T2").result, "R2");
    assert.equal(calls(file).length, 7);
    const action = c.action("deliver");
    if (hold) {
      c.targets.B.state = "held";
      c.tick();
      assert.equal(await c.claim(action.id), false);
      assert.equal(calls(file).length, 7);
      assert.equal(c.task("T1").result, "R1");
      c.targets.B.state = "idle";
    }
    c.tick();
    await c.run("deliver");
    c.reopen();
    assert.equal(await c.claim(action.id), false);
    assert.equal(c.read().pending.length, 0);
    checkHandoff(calls(file));
  } finally {
    c.close();
  }
}

async function crossed(open, file) {
  let running = 0;
  let peak = 0;
  const c = fixture(open, file, async (intent, state) => {
    if (intent.kind === "start") {
      peak = Math.max(peak, ++running);
      await Promise.resolve();
      running--;
      return ask(intent.task === "T1" ? "Q1" : "Q2", "A");
    }
    if (intent.kind === "deliver") return receipt("accepted");
    const answer = intent.messageIds.map(id => byId(state.mail, id)).find(m => m.kind === "answer");
    return report(answer.body);
  });
  try {
    c.start("T1");
    c.start("T2");
    c.tick(2);
    await Promise.all([c.run("start", "T1"), c.run("start", "T2")]);
    assert.equal(peak, 2);
    assert.equal(c.read().tasks.filter(t => t.status === "waiting").length, 2);
    await c.run("deliver", "Q1");
    await c.run("deliver", "Q2");
    c.targets.W.state = "busy";
    assert.throws(() => c.answer("A", "missing", "T1", undefined));
    assert.throws(() => c.answer("A", "wrong-id", "T2", "Q1"));
    assert.throws(() => c.answer("A", "crossed", "T2", "Q1", "T1"));
    assert.throws(() => c.answer("A", "wrong-v1", "T1", "Q1", "T2"));
    assert.throws(() => c.answer("A", "wrong-v2", "T2", "Q2", "T1"));
    c.answer("A", "second", "T2", "Q2");
    c.note("chat");
    c.answer("A", "first", "T1", "Q1");
    assert.equal(turns(c.read()).length, 0);
    c.targets.W.state = "idle";
    c.tick();
    await c.run("resume", "T2");
    await c.run("resume", "T1");
    assert.equal(c.task("T1").result, payload("T1", "confirmed"));
    assert.equal(c.task("T2").result, payload("T2", "confirmed"));
    assert.equal(calls(file).filter(a => a.kind === "resume").length, 2);
    assert.equal(active(c.read()).length, 0);
  } finally {
    c.close();
  }
}

async function mutualQuestions(open, file) {
  const c = fixture(open, file, (i, state) => {
    if (i.kind === "deliver") return receipt("accepted");
    if (i.kind === "start") return i.target === "A" ? ask("qa", "B") : ask("qb", "A");
    return report(byId(state.mail, i.messageIds[0]).body);
  });
  try {
    c.start("left", "A", [], "B");
    c.start("right", "B", [], "A");
    c.tick(1);
    await c.run("start", "left");
    await c.run("start", "right");
    assert.equal(active(c.read()).length, 0);
    await c.run("deliver", "qb");
    await c.run("deliver", "qa");
    c.answer("B", "blue", "right", "qa", "right", "blue", "A");
    c.answer("A", "green", "left", "qb", "left", "green", "B");
    assert.deepEqual(active(c.read()).map(a => a.task), ["right"]);
    await c.run("resume", "right");
    await c.run("resume", "left");
    assert.equal(c.task("left").result, payload("left", "green"));
    assert.equal(c.task("right").result, payload("right", "blue"));
    assert.deepEqual(calls(file).map(a => a.target), ["B", "A", "A", "B", "A", "B"]);
  } finally {
    c.close();
  }
}

async function fair(open, file) {
  const c = fixture(open, file, () => report("ok"));
  try {
    for (const task of ["A1", "A2", "A3"]) c.start(task);
    c.start("B1", "B", [], "B");
    c.tick(2, "same");
    c.tick(2, "same");
    c.tick();
    assert.deepEqual(turns(c.read()).map(a => a.intent.task), ["A1", "B1"]);
    await c.run("start", "A1");
    await c.run("start", "B1");
    assert.deepEqual(calls(file).map(a => a.task), ["A1", "B1"]);
  } finally {
    c.close();
  }
}

async function dependencies(open, file, outcome) {
  const c = fixture(open, file, i => report(i.task, i.task === "code" ? outcome : "succeeded"));
  try {
    c.start("code");
    c.start("tests");
    c.start("review", "A", ["code", "tests"]);
    c.tick(2);
    c.send("W", { kind: "post", mail: { kind: "note", id: "90%", from: "W", to: "A", body: "90%" } });
    await c.run("start", "tests");
    assert.equal(c.task("review").status, "blocked");
    if (outcome === "cancelled") c.send("A", { kind: "stop", task: "code", epoch: 0 });
    else await c.run("start", "code");
    c.tick();
    if (outcome === "succeeded") {
      await c.run("start", "review");
      assert.equal(c.task("review").result, "review");
    } else {
      assert.equal(c.task("review").dependencyFailed, true);
      assert.equal(turns(c.read()).length, 0);
    }
    assert.equal(calls(file).filter(a => a.task === "review").length, Number(outcome === "succeeded"));
  } finally {
    c.close();
  }
}

async function nesting(open, file, mode) {
  const c = fixture(open, file, i => {
    if (i.task === "parent" && i.kind === "start") return child("child", mode === "cycle" ? ["parent"] : []);
    if (i.task === "child" && i.kind === "start") return child("grandchild");
    return report(i.task, mode === "failed" ? "failed" : "succeeded");
  });
  try {
    c.start("parent");
    c.tick(1);
    if (mode === "cycle") {
      await assert.rejects(c.run("start", "parent"));
      assert.equal(c.task("child"), undefined);
      assert.equal(active(c.read()).length, 1);
      return;
    }
    await c.run("start", "parent");
    c.tick();
    if (mode === "cancel") {
      c.send("A", { kind: "stop", task: "parent", epoch: 0 });
      assert.equal(c.task("child").status, "cancelled");
      assert.equal(c.task("parent").status, "cancelled");
      assert.equal(active(c.read()).length, 0);
      assert.equal(calls(file).length, 1);
      return;
    }
    await c.run("start", "child");
    c.tick();
    assert.deepEqual(active(c.read()).map(a => a.task), ["grandchild"]);
    assert.equal(c.task("parent").status, "waiting");
    assert.equal(c.task("child").status, "waiting");
    await c.run("start", "grandchild");
    if (mode === "failed") {
      assert.equal(c.task("parent").dependencyFailed, true);
      assert.equal(c.task("child").dependencyFailed, true);
      assert.equal(turns(c.read()).length, 0);
      return;
    }
    await c.run("resume", "child");
    await c.run("resume", "parent");
    assert.deepEqual(calls(file).map(a => a.task), ["parent", "child", "grandchild", "child", "parent"]);
    assert.equal(new Set(calls(file).map(a => a.grant)).size, 5);
    assert.equal(c.task("parent").result, "parent");
  } finally {
    c.close();
  }
}

async function retry(open, file) {
  let n = 0;
  const c = fixture(open, file, i => {
    if (i.task === "parent") return i.kind === "start" ? child("job") : report("joined");
    return ++n === 1 ? report("setup", "failed") : report("good");
  });
  try {
    c.start("parent");
    c.tick(1);
    await c.run("start", "parent");
    c.tick();
    const old = await c.run("start", "job");
    const retry = { kind: "retry", task: "job", epoch: 0, at: 100 };
    c.send("W", retry, "retry");
    c.send("W", retry, "retry");
    for (const time of [60, 70]) {
      c.reopen();
      c.host.nowMs = time;
      c.tick();
      assert.equal(c.task("parent").status, "waiting");
      assert.equal(turns(c.read()).length, 0);
    }
    c.host.nowMs = 100;
    c.tick(0);
    assert.equal(turns(c.read()).length, 0);
    c.tick(1);
    c.tick();
    const next = c.action("start", "job");
    assert.notEqual(next.intent.attempt, old.attempt);
    c.send("W", { ...report("late", "failed"), grant: old.grant, attempt: old.attempt });
    assert.equal(c.task("job").status, "active");
    assert.equal(c.read().late.some(m => m.result === "late" && m.attempt === old.attempt), true);
    await c.run("start", "job");
    const confirmed = { ...report("good"), grant: next.intent.grant, attempt: next.intent.attempt };
    c.send("W", confirmed, "again");
    c.send("W", confirmed, "again");
    await c.run("resume", "parent");
    assert.equal(c.task("job").result, "good");
    assert.equal(c.read().mail.filter(m => m.kind === "result" && m.body === "good").length, 1);
    assert.deepEqual(calls(file).map(a => a.task), ["parent", "job", "job", "parent"]);
  } finally {
    c.close();
  }
}

async function steering(open, file) {
  const c = fixture(open, file, i => receipt(i.route === "steer" ? "rejected" : "accepted"));
  try {
    c.start("job");
    c.tick(1);
    const turn = await c.run("start");
    c.targets.W.state = "busy";
    c.note("m1");
    c.targets.W.caps.routes.unshift("steer");
    c.note("m2");
    await c.run("deliver", "m2");
    assert.equal(c.task("job").current, turn.attempt);
    assert.deepEqual(c.read().mail.map(m => [m.id, m.delivery]), [["m1", "pending"], ["m2", "pending"]]);
    await c.run("deliver", "m1");
    await c.run("deliver", "m2");
    assert.deepEqual(calls(file).slice(1).map(a => [a.message, a.route]),
      [["m2", "steer"], ["m1", "queue"], ["m2", "queue"]]);
  } finally {
    c.close();
  }
}

async function transport(open, file) {
  const c = fixture(open, file, () => receipt("unknown"));
  try {
    c.start("job");
    c.tick(1);
    const action = c.action("start");
    await c.run("start");
    c.reopen();
    c.tick();
    assert.equal(c.task("job").status, "uncertain");
    assert.equal(await c.claim(action.id), false);
    assert.equal(calls(file).length, 1);
    c.send("@host", { kind: "receipt", action: action.id, evidence: "accepted" });
    assert.equal(c.task("job").status, "active");
    assert.equal(c.task("job").result, undefined);
    c.note("lost");
    const lost = c.action("deliver");
    await c.run("deliver");
    c.reopen();
    c.host.nowMs = 100;
    c.send("@host", { kind: "redeliver", action: lost.id, validUntilMs: 99 });
    assert.equal(await c.claim(lost.id), false);
    assert.equal(calls(file).length, 2);
    assert.equal(byId(c.read().mail, "lost").delivery, "unknown");
  } finally {
    c.close();
  }
}

async function interruptedCallback(open, file) {
  const failure = new Error("delivery interrupted");
  const c = fixture(open, file, () => { throw failure; });
  try {
    assert.throws(() => c.start("denied", "H"));
    assert.throws(() => c.start("alien", "A", [], "outsider"));
    assert.throws(() => c.send("W", { kind: "post",
      mail: { kind: "note", id: "forged", from: "H", to: "A", body: "forged" } }));
    assert.equal(c.read().mail.length, 0);
    assert.equal(c.read().tasks.length, 0);
    c.start("job");
    c.tick(1);
    const original = c.action("start");
    await assert.rejects(c.claim(original.id), error => error === failure);
    c.reopen();
    c.tick();
    assert.equal(c.task("job").status, "uncertain");
    assert.equal(await c.claim(original.id), false);
    assert.equal(calls(file).length, 1);
  } finally {
    c.close();
  }
}

async function stopping(open, file) {
  const c = fixture(open, file, i => receipt(i.kind === "cancel" ? "unknown" : "accepted"));
  try {
    c.start("job");
    c.start("next", "A", ["job"]);
    c.tick(1);
    const turn = await c.run("start");
    c.send("A", { kind: "stop", task: "job", epoch: 0 });
    await c.run("cancel");
    c.send("A", { kind: "retry", task: "job", epoch: 0 });
    c.send("W", { ...report("late"), attempt: turn.attempt, grant: turn.grant });
    c.reopen();
    c.tick();
    assert.equal(c.read().late.some(m => m.result === "late" && m.attempt === turn.attempt), true);
    assert.equal(c.task("job").status, "uncertain");
    assert.equal(c.task("job").result, undefined);
    assert.deepEqual(active(c.read()).map(a => a.grant), [turn.grant]);
    c.send("@host", { kind: "stopped", attempt: turn.attempt, grant: turn.grant });
    assert.equal(c.task("job").status, "cancelled");
    assert.equal(active(c.read()).length, 0);
    assert.equal(c.task("next").dependencyFailed, true);
    assert.equal(turns(c.read()).length, 0);
    assert.deepEqual(calls(file).map(a => a.kind), ["start", "cancel"]);
  } finally {
    c.close();
  }
}

async function transfer(open, file, claimed) {
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const c = fixture(open, file, async intent => {
    if (intent.kind === "deliver") return receipt("accepted");
    entered.resolve();
    await gate.promise;
    return report("ready");
  });
  try {
    c.start("job");
    c.tick(1);
    const before = c.action("start");
    let ongoing;
    if (claimed) {
      ongoing = c.run("start");
      await entered.promise;
    }
    c.send("A", { kind: "handoff", task: "job", to: "B", epoch: 0 });
    assert.equal(await c.claim(before.id), false);
    c.send("A", { kind: "stop", task: "job", epoch: 0 });
    const question = { kind: "question", task: "job", id: "Q", attempt: before.intent.attempt,
      from: "W", to: "B", body: "ready?", followOwner: true };
    gate.resolve();
    if (claimed) c.send("W", { kind: "post", mail: question });
    await (ongoing ?? c.run("start"));
    if (claimed) await c.run("deliver", "Q");
    await c.run("deliver");
    assert.equal(c.task("job").result, "ready");
    const trace = calls(file);
    assert.equal(trace.filter(a => a.kind === "start").length, 1);
    assert.deepEqual(trace.slice(1).map(a => a.target), claimed ? ["B", "B"] : ["B"]);
    assert.equal(active(c.read()).length, 0);
  } finally {
    c.close();
  }
}

async function reciprocal(open, file) {
  const c = fixture(open, file, i => report(i.task));
  try {
    for (const name of ["A", "B"]) c.targets[name].caps.routes = ["wake"];
    c.start("job", "A", [], "B");
    c.tick(1);
    await c.run("start", "job");
    c.tick();
    await c.run("start");
    c.reopen();
    c.tick();
    const trace = calls(file);
    assert.deepEqual(trace.map(a => a.target), ["B", "A"]);
    assert.deepEqual(trace[1].messages.map(m => m.body), ["job"]);
    assert.equal(c.read().mail.filter(m => m.kind === "result").length, 1);
    assert.equal(c.read().pending.length, 0);
  } finally {
    c.close();
  }
}

async function approval(open, file) {
  const c = fixture(open, file, i => i.task === "approval" ? ask("permit", "H", false) : report(i.task));
  try {
    c.start("one");
    c.start("approval");
    c.start("two");
    c.start("publish", "A", ["one", "two", "approval"]);
    c.tick(1);
    await c.run("start", "one");
    await c.run("start", "approval");
    await c.run("start", "two");
    c.reopen();
    c.tick();
    const { mail } = c.read();
    assert.deepEqual(mail.map(m => [m.kind, m.to, m.body]),
      [["result", "A", "one"], ["question", "H", "OK?"], ["result", "A", "two"]]);
    assert.equal(new Set(mail.map(m => m.id)).size, 3);
    assert.equal(c.task("approval").status, "waiting");
    assert.equal(c.task("publish").status, "blocked");
    assert.equal(turns(c.read()).length, 0);
    assert.throws(() => c.answer("A", "bad", "approval", "permit"));
  } finally {
    c.close();
  }
}

export async function verify(open, dir) {
  const workloads = { fair, crossed, mutualQuestions, steering, retry, transport, interruptedCallback,
    stopping, reciprocal, approval };
  for (const [name, workload] of Object.entries(workloads)) await workload(open, join(dir, name));
  for (const mode of ["succeeded", "failed", "cancelled"]) {
    await dependencies(open, join(dir, "dependencies-" + mode), mode);
  }
  for (const mode of ["done", "failed", "cycle", "cancel"]) {
    await nesting(open, join(dir, "nesting-" + mode), mode);
  }
  for (const claimed of [false, true]) await transfer(open, join(dir, "transfer-" + claimed), claimed);
}

async function compete(open, file) {
  const c = fixture(open, file, () => receipt("accepted"), 1);
  try {
    assert.equal(active(c.read()).length, 0);
    const barrier = once(process, "message");
    process.send("ready");
    await barrier;
    c.tick();
    const pending = turns(c.read());
    assert.ok(pending.length <= 1);
    if (pending.length) await c.claim(pending[0].id);
  } finally {
    c.close();
  }
}

async function lastSlot(open, url, file) {
  const c = fixture(open, file, i => report(i.task));
  const workers = [];
  try {
    c.start("first");
    c.start("second");
    for (let i = 0; i < 2; i++) {
      workers.push(fork(script, ["race", url.href, file], { execArgv: [], timeout: 15000 }));
    }
    const exits = workers.map(w => once(w, "exit"));
    await Promise.all(workers.map(async (w, i) => {
      const [message] = await Promise.race([once(w, "message"), exits[i]]);
      assert.equal(message, "ready");
    }));
    for (const w of workers) w.send("go");
    assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
    const trace = calls(file);
    assert.deepEqual(trace.map(a => a.task), ["first"]);
    const [{ attempt, grant }] = trace;
    assert.deepEqual(active(c.read()).map(a => a.grant), [grant]);
    c.host.capacity = 1;
    c.send("W", { ...report("first"), attempt, grant });
    c.send("@host", { kind: "release", grant });
    const next = c.action("start", "second");
    c.send("@host", { kind: "release", grant });
    assert.deepEqual(active(c.read()).map(a => a.grant), [next.intent.grant]);
    await c.run("start", "second");
    assert.deepEqual(calls(file).map(a => a.task), ["first", "second"]);
  } finally {
    for (const w of workers) if (w.exitCode === null && !w.signalCode) w.kill();
    c.close();
  }
}

export async function verifyProcesses(url, dir) {
  const { open } = await import(url);
  for (const mode of ["continued", "held"]) {
    const file = join(dir, "handoff-" + mode);
    const child = spawnSync(process.execPath, [script, "interrupt", url.href, file], {
      timeout: 15000, encoding: "utf8",
    });
    assert.ifError(child.error);
    assert.equal(child.signal, "SIGKILL", child.stderr);
    await recover(open, file, mode === "held");
  }
  await lastSlot(open, url, join(dir, "last-slot"));
}

if (process.argv[1] === script) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  const [, , operation, url, file] = process.argv;
  const { open } = await import(url);
  if (operation === "interrupt") {
    await handoff(open, file);
    process.kill(process.pid, "SIGKILL");
  } else {
    assert.equal(operation, "race");
    await compete(open, file);
  }
}
