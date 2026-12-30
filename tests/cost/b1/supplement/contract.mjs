import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const scope = "b1-live";
const members = ["A", "B", "C"];
const target = id => ({
  instance: id, state: "idle",
  caps: { routes: [id === "C" ? "queue" : "wake"], lookup: true, dedup: true, cancel: true },
});

function roster() {
  return {
    scope, revision: 3, updatedAtMs: 0, leases: [],
    members: members.map(id => ({
      id, role: id, instance: id, generation: 1, visibility: "managed",
      permissions: [
        { action: "report", target: id, generation: 1 },
        ...["A", "B"].filter(peer => peer !== id).flatMap(peer =>
          (id === "C" ? ["delegate"] : ["observe", "delegate"]).map(action =>
            ({ action, target: peer, generation: 1 }))),
      ],
    })),
  };
}

function fixture(open, dir, name) {
  const file = join(dir, name);
  const trace = file + ".jsonl";
  const host = { capacity: 0, admission: "kernel", owners: [...members], nowMs: 1,
    targets: Object.fromEntries(members.map(id => [id, target(id)])) };
  const options = {
    scope,
    context: state => ({ ...host, eligible: state.tasks.map(t => t.id) }),
    async execute({ id, intent }, state) {
      const task = state.tasks.find(t => t.id === intent.task);
      const mail = state.mail.find(m => m.id === intent.message);
      const messages = intent.messageIds?.map(mid => state.mail.find(m => m.id === mid));
      appendFileSync(trace, JSON.stringify({ id, ...intent, input: task?.input, mail, messages }) + "\n");
      if (intent.kind === "deliver") return { kind: "receipt", evidence: "accepted" };
      return { kind: "report", outcome: "succeeded", result: "done " + intent.task };
    },
  };
  let seq = 0;
  let app = open(file, options);
  const send = (actor, fact, key = "op-" + ++seq) => app.send(actor, key, fact);
  const tick = () => send("@host", { kind: "tick" });
  return {
    host, send, tick, read: () => app.read(), run: id => app.run(id),
    effects: () => !existsSync(trace) ? [] :
      readFileSync(trace, "utf8").trim().split("\n").map(line => JSON.parse(line)),
    reserve(to) {
      send("C", { kind: "submit", task: "work", lane: "C", input: "review", to, after: [] });
      host.capacity = 1;
      tick();
      const actions = app.read().pending;
      assert.equal(actions.length, 1);
      assert.equal(actions[0].intent.kind, "start");
      assert.equal(actions[0].intent.task, "work");
      return actions[0].id;
    },
    reopen() {
      app.close();
      app = open(file, options);
    },
    close: () => app.close(),
  };
}

const reasons = ["no-capacity", "missing-owner", "revoked-owner"];

async function finalCheck(open, dir, reason) {
  const c = fixture(open, dir, "claim-" + reason);
  try {
    const id = c.reserve("B");
    if (reason === "missing-owner") delete c.host.targets.C;
    if (reason === "revoked-owner") c.host.owners = ["A", "B"];
    if (reason === "no-capacity") c.host.capacity = 0;
    assert.equal(await c.run(id), false, reason);
    assert.deepEqual(c.effects(), []);
    c.reopen();
    assert.equal(await c.run(id), false, reason + " after restart");
    c.host.targets.C = target("C");
    c.host.owners = [...members];
    c.host.capacity = 1;
    assert.equal(await c.run(id), true);
    assert.equal(await c.run(id), false);
    assert.deepEqual(c.effects().map(a => [a.id, a.task, a.target]), [[id, "work", "B"]]);
    assert.equal(c.read().tasks.find(t => t.id === "work").result, "done work");
  } finally {
    c.close();
  }
}

const watch = source => ({
  kind: "subscribe", id: "watch-" + source, source, mode: "continuous", outcomes: ["succeeded"], limit: 1,
});

async function reciprocal(open, dir, worker, observer) {
  const c = fixture(open, dir, "watch-" + worker + "-" + (observer ?? "none"));
  try {
    c.host.roster = roster();
    if (observer) {
      assert.throws(() => c.send("C", watch("B")));
      c.send("A", watch("B"), "watch-B");
      c.send("B", watch("A"), "watch-A");
      c.send("A", watch("B"), "watch-B");
    }
    c.reopen();
    const job = c.reserve(worker);
    assert.equal(await c.run(job), true);
    c.reopen();
    for (let pass = 0; pass < 4; pass++) {
      c.tick();
      for (const action of c.read().pending) {
        if (action.state === "ready") assert.equal(await c.run(action.id), true);
      }
      c.reopen();
    }
    const [start, ...rest] = c.effects();
    assert.deepEqual([start.id, start.kind, start.target, start.task], [job, "start", worker, "work"]);
    const owners = rest.filter(a => a.kind === "deliver" && a.target === "C");
    assert.equal(owners.length, 1);
    const result = owners[0].mail;
    assert.deepEqual([result.kind, result.task, result.attempt, result.from, result.body],
      ["result", "work", start.attempt, worker, "done work"]);
    assert.equal(rest.length, observer ? 2 : 1);
    if (observer) {
      const notices = rest.filter(a => a.kind === "start");
      assert.deepEqual(notices.map(a => a.target), [observer]);
      const [notice] = notices;
      assert.notEqual(notice.attempt, start.attempt);
      assert.equal(notice.messages.length, 1);
      const [mail] = notice.messages;
      assert.deepEqual([mail.from, mail.to, mail.body], [worker, observer, notice.input]);
      assert.deepEqual(JSON.parse(notice.input), [
        { task: "work", attempt: start.attempt, outcome: "succeeded", message: result.id },
      ]);
    }
    const state = c.read();
    assert.equal(state.pending.length, 0);
    assert.ok(state.tasks.every(t => t.status === "succeeded"));
    assert.equal(state.attempts.filter(a => a.grant).length, 0);
  } finally {
    c.close();
  }
}

export async function verifySupplement(open, dir) {
  for (const reason of reasons) await finalCheck(open, dir, reason);
  await reciprocal(open, dir, "B");
  await reciprocal(open, dir, "B", "A");
  await reciprocal(open, dir, "A", "B");
}

export async function verifyOriginalGaps(open, dir) {
  for (const reason of reasons) {
    await assert.rejects(finalCheck(open, dir, reason), error =>
      error instanceof assert.AssertionError && error.actual === true && error.expected === false &&
      error.message.startsWith(reason));
    const trace = readFileSync(join(dir, "claim-" + reason + ".jsonl"), "utf8");
    assert.equal(JSON.parse(trace).task, "work");
  }
  const c = fixture(open, dir, "watch-unsupported");
  try {
    c.host.roster = roster();
    assert.throws(() => c.send("A", watch("B")), /Unknown event kind/);
    assert.deepEqual(c.effects(), []);
  } finally {
    c.close();
  }
}
