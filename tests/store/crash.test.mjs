import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openStore } from "agentkernel-scheduler/sqlite";
import { fixture } from "./crash-child.mjs";

const cases = [
  ["before-commit", 0, null],
  ["after-commit", 0, "ready"],
  ["after-claim", 0, "unknown"],
  ["received", 1, "unknown"],
  ["before-result-commit", 1, "unknown"],
  ["after-result-commit", 1, "ready"],
  ["notified", 2, "unknown"],
  ["control", 2, null],
];

function judge(log) {
  assert.equal(log.length, 2);
  const [work, notice] = log;
  assert.ok(work.id && notice.id && work.id !== notice.id);
  assert.deepEqual([work.intent.kind, work.intent.target, work.intent.task, work.body],
    ["start", "worker", "T", " patch "]);
  assert.deepEqual([notice.intent.kind, notice.intent.target, notice.body], ["deliver", "owner", "PATCH"]);
}

test("C04 F18 catches missing, duplicate, misdirected and unbound receiver evidence", () => {
  const work = { id: "S", intent: { kind: "start", target: "worker", task: "T" }, body: " patch " };
  const notice = { id: "D", intent: { kind: "deliver", target: "owner" }, body: "PATCH" };
  judge([work, notice]);
  for (const invalid of [
    [], [work], [notice, work], [work, work, notice], [work, notice, notice],
    [work, { ...notice, id: "S" }], [work, { ...notice, body: "another result" }],
    [work, { ...notice, intent: { ...notice.intent, target: "other" } }],
  ]) assert.throws(() => judge(invalid), assert.AssertionError);
});

function receiver(path, { lookup, dedup }) {
  writeFileSync(path, "");
  const read = () => readFileSync(path, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
  const calls = [];
  function accept(effect) {
    calls.push(effect.id);
    const prior = dedup && read().find(entry => entry.id === effect.id);
    if (prior) assert.deepEqual(effect, prior);
    else appendFileSync(path, JSON.stringify(effect) + "\n", { flush: true });
    return { id: effect.id, result: effect.body.trim().toUpperCase() };
  }
  function query(action) {
    assert.ok(lookup);
    assert.equal(action.intent.kind, "inspect");
    return read().find(effect => effect.id === action.intent.original);
  }
  return { accept, read, calls, query };
}

async function exercise(path, scope, point, caps, receiver) {
  const child = fork(new URL("./crash-child.mjs", import.meta.url),
    [path, scope, point, JSON.stringify(caps)], { silent: true, execArgv: [], timeout: 5000 });
  let stderr = "";
  let hit;
  let failure;
  child.stderr.on("data", data => { stderr += data; });
  child.on("message", message => {
    try {
      const ack = message.effect && receiver.accept(message.effect);
      if (message.point === point) {
        hit = message.id ?? ack.id;
        assert.ok(child.kill("SIGKILL"));
      } else {
        assert.ok(ack);
        child.send(ack);
      }
    } catch (error) {
      failure = error;
      child.kill("SIGKILL");
    }
  });
  const [code, signal] = await once(child, "close");
  if (failure) throw failure;
  if (point === "control") assert.equal(code, 0, stderr);
  else {
    assert.equal(signal, "SIGKILL", stderr);
    assert.ok(hit);
  }
  return hit;
}

function confirm(store, f, receiver, effect, caps, point) {
  assert.equal(store.claim(effect.id, f.facts), undefined);
  const queries = store.read().graph.pending.filter(a => a.intent.kind === "inspect");
  assert.deepEqual(queries.map(q => q.intent.original), caps.lookup ? [effect.id] : []);
  if (caps.lookup) {
    const found = receiver.query(store.claim(queries[0].id, f.facts));
    assert.equal(found?.id, point === "after-claim" ? undefined : effect.id);
  }
  if (point === "after-claim") {
    // The sender died at the barrier before its first IPC send. Its absence from the log alone is insufficient.
    assert.equal(f.receipt(effect.id, "rejected").outcome, "applied");
    assert.equal(f.apply("retry", { kind: "retry", task: "T", epoch: 0 }, "owner").outcome, "applied");
    const [retry] = f.tick("authorized-retry").actions;
    assert.notEqual(retry.intent.attempt, effect.intent.attempt);
    return retry;
  }

  const sent = receiver.read().find(entry => entry.id === effect.id);
  assert.deepEqual(sent.intent, effect.intent);
  const redeliver = validUntilMs => f.apply("retry-" + validUntilMs,
    { kind: "redeliver", action: effect.id, validUntilMs }).actions;
  assert.deepEqual(redeliver(10), []);
  const again = redeliver(20);
  if (caps.dedup && point === "notified") {
    assert.deepEqual(again.map(a => a.id), [effect.id]);
    receiver.accept(f.claim(effect.id));
  } else assert.deepEqual(again, []);
  assert.equal(f.receipt(sent.id, "accepted").outcome, "applied");
}

function verify(path, scope, point, count, status, hit, caps, receiver) {
  const store = openStore(path, scope);
  try {
    const f = fixture(store, scope, caps);
    const before = store.read().graph;
    const pending = before.pending[0];
    const restored = store.recover(f.facts).graph;
    assert.deepEqual(store.read().graph, restored);
    assert.equal(restored.pending.find(a => a.id === hit)?.state, status ?? undefined);
    if (status) {
      assert.equal(pending.id, hit);
      assert.equal(pending.state, status === "ready" ? "ready" : "inflight");
      assert.equal(restored.pending.filter(a => a.intent.kind !== "inspect").length, 1);
      assert.deepEqual(store.recover(f.facts).graph.pending, restored.pending);
      assert.deepEqual(f.tick("probe").actions, []);
      assert.equal(f.submit().outcome, "duplicate");
    }
    assert.equal(receiver.calls.length, count);
    assert.equal(receiver.read().length, count);
    let start;
    if (point === "before-commit") {
      assert.deepEqual(restored.tasks, []);
      assert.deepEqual(restored.pending, []);
      assert.equal(f.submit().outcome, "applied");
      [start] = f.tick("dispatch").actions;
    } else if (point === "after-commit") {
      start = pending;
    } else if (status === "unknown") {
      if (pending.intent.kind === "start") {
        assert.equal(restored.tasks[0].status, "uncertain");
        assert.equal(restored.attempts[0].grant, pending.intent.grant);
      }
      start = confirm(store, f, receiver, pending, caps, point);
    }
    if (start) {
      const ack = receiver.accept(f.claim(start.id));
      assert.equal(f.receipt(ack.id, "accepted").outcome, "applied");
    }
    if (point === "after-result-commit" || point === "notified" || point === "control") {
      assert.equal(restored.tasks[0].result, "PATCH");
    } else {
      const [accepted] = receiver.read();
      assert.equal(store.read().graph.tasks[0].status, "active");
      f.complete(accepted.intent, accepted.body.trim().toUpperCase());
    }
    if (point !== "notified" && point !== "control") {
      const [notice] = store.read().graph.pending;
      assert.equal(notice.intent.kind, "deliver");
      const ack = receiver.accept(f.claim(notice.id));
      assert.equal(f.receipt(ack.id, "accepted").outcome, "applied");
    }
    const final = store.recover(f.facts).graph;
    assert.deepEqual(final.pending, []);
    assert.deepEqual(final.tasks.map(t => [t.status, t.result]), [["succeeded", "PATCH"]]);
    assert.equal(final.attempts.some(a => a.grant), false);
    assert.equal(final.mail.filter(m => m.delivery === "accepted" && m.body === "PATCH").length, 1);
    assert.equal(receiver.calls.length, point === "notified" && caps.dedup ? 3 : 2);
    judge(receiver.read());
  } finally {
    store.close();
  }
}

for (const lookup of [false, true]) for (const dedup of [false, true]) {
  const caps = { lookup, dedup };
  for (const [point, count, status] of cases) {
    test(`C04 ${point} lookup=${lookup} dedup=${dedup}`, { timeout: 25_000 }, async t => {
      for (let run = 0; run < 3; run++) {
        const dir = mkdtempSync(join(tmpdir(), "ak-c04-"));
        t.after(() => rmSync(dir, { recursive: true, force: true }));
        const scope = [point, lookup, dedup, run].join("-");
        const path = join(dir, "host.sqlite");
        const endpoint = receiver(join(dir, "effects.jsonl"), caps);
        const hit = await exercise(path, scope, point, caps, endpoint);
        verify(path, scope, point, count, status, hit, caps, endpoint);
        t.diagnostic(JSON.stringify({ scope, hit, calls: endpoint.calls,
          accepted: endpoint.read().map(({ id, intent }) => [id, intent.kind, intent.target]) }));
      }
    });
  }
}
