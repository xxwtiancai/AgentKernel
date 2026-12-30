import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openStore } from "agentkernel-scheduler/sqlite";
import { fixture } from "./crash-child.mjs";

const caps = { lookup: true, dedup: true };
const expiry = 100;
const service = fileURLToPath(new URL("./durability-receiver.mjs", import.meta.url));

function scenario(t, scope) {
  const dir = mkdtempSync(join(tmpdir(), "ak-durability-"));
  const host = join(dir, "sender.db");
  const inbox = join(dir, "receiver.db");
  const stores = [];
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function open(path = host) {
    const store = openStore(path, scope);
    stores.push(store);
    const f = fixture(store, scope, caps);
    f.facts.targets.next = { ...f.facts.targets.owner, instance: "next" };
    return { store, ...f };
  }
  function endpoint(request = {}, file = inbox) {
    const child = spawnSync(process.execPath, [service, file], {
      input: JSON.stringify(request), encoding: "utf8", timeout: 5000,
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  }
  function deliver(f, action, file) {
    const effect = f.claim(action.id);
    const { receipt } = endpoint({ effect, expiry, query: effect.id }, file);
    assert.equal(receipt, effect.id);
    assert.equal(f.receipt(receipt, "accepted").outcome, "applied");
  }
  async function crash(boundary, onClaim) {
    const child = fork(new URL("./crash-child.mjs", import.meta.url),
      [host, scope, boundary, JSON.stringify(caps)], { silent: true, execArgv: [], timeout: 10000 });
    const closed = once(child, "close");
    let hit, stderr = "", failure;
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("message", ({ point, id, effect }) => {
      try {
        if (point === "after-claim") {
          onClaim(id);
          return child.send({ id });
        }
        if (effect) {
          const { receipt } = endpoint({ effect, expiry, query: effect.id });
          assert.equal(receipt, effect.id);
        }
        if (point === boundary || (onClaim && point === "received")) {
          hit = id ?? effect.id;
          assert.ok(child.kill("SIGKILL"));
          return;
        }
        assert.equal(point, "received");
        child.send({ id: effect.id, result: effect.body.trim().toUpperCase() });
      } catch (error) {
        failure = error;
        child.kill("SIGKILL");
      }
    });
    const [status, signal] = await closed;
    if (failure) throw failure;
    assert.equal(status, null, stderr);
    assert.equal(signal, "SIGKILL", stderr);
    assert.ok(hit);
    return hit;
  }
  return { open, endpoint, crash, deliver, dir, host, inbox };
}

test("08 a real in-flight handoff reconciles the original worker once and routes its result to the successor", async t => {
  for (let run = 1; run <= 3; run++) {
    const scope = "handoff-" + run;
    const s = scenario(t, scope);
    let claimed;
    const hit = await s.crash("after-claim", id => {
      claimed = id;
      const f = s.open();
      const before = f.store.read();
      assert.deepEqual(before.graph.pending.map(a => [a.id, a.state]), [[id, "inflight"]]);
      const move = { kind: "handoff", task: "T", epoch: 0, to: "next" };
      assert.throws(() => f.store.apply({ schema: 2, scope, id: "unauthorized", actor: "owner", fact: move },
        { ...f.facts, principal: "owner", instance: "owner", authorized: false }));
      assert.deepEqual(f.store.read(), before);
      const moved = f.apply("move", move, "owner");
      assert.equal(moved.outcome, "applied");
      assert.deepEqual(moved.actions, []);
      assert.deepEqual(moved.next.graph.pending.map(a => a.id), [id]);
      assert.equal(f.store.claim(id, f.facts), undefined);
      assert.deepEqual(f.tick("while-claimed").actions, []);
    });
    assert.equal(hit, claimed);
    const f = s.open();
    const recovered = f.store.recover(f.facts).graph;
    assert.deepEqual(recovered.tasks.map(task => [task.owner, task.epoch, task.status]), [["next", 1, "uncertain"]]);
    assert.equal(recovered.attempts.length, 1);
    assert.equal(f.store.claim(hit, f.facts), undefined);
    const inspect = recovered.pending.find(a => a.intent.kind === "inspect");
    const check = f.store.claim(inspect.id, f.facts);
    assert.equal(check.intent.original, hit);
    const { audit, receipt } = s.endpoint({ query: check.intent.original });
    assert.equal(receipt, hit);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].intent.grant, recovered.attempts[0].grant);
    assert.equal(f.receipt(receipt, "accepted").outcome, "applied");
    const turn = audit[0].intent;
    const [ask] = f.apply("ask", { kind: "post", mail: {
      kind: "question", id: "Q", from: "worker", to: "next", body: "Which revision?",
      task: "T", attempt: turn.attempt, followOwner: true,
    } }, "worker").actions;
    s.deliver(f, ask);
    assert.equal(f.apply("late", { kind: "stop", task: "T", epoch: 0 }, "owner").outcome, "stale");
    const notice = f.complete(turn, audit[0].body.trim().toUpperCase());
    s.deliver(f, notice);
    const effects = s.endpoint().audit.map(({ intent, body }) => [intent.kind, intent.target, body]);
    assert.deepEqual(effects, [["start", "worker", " patch "], ["deliver", "next", "Which revision?"],
      ["deliver", "next", "PATCH"]]);
    assert.deepEqual(f.store.read().graph.pending, []);
    assert.deepEqual(f.tick("again").actions, []);
    assert.equal(f.store.read().graph.attempts[0].grant, undefined);
    t.diagnostic(JSON.stringify({ scope, claimedBeforeMove: true, signal: "SIGKILL", effects }));
  }
});

test("13 an empty lookup after receipt expiry cannot reissue a notification or change its key", async t => {
  for (let run = 1; run <= 3; run++) {
    const scope = "retention-" + run;
    const s = scenario(t, scope);
    const hit = await s.crash("notified");
    const f = s.open();
    f.facts.nowMs = expiry;
    const recovered = f.store.recover(f.facts).graph;
    const inspection = recovered.pending.find(a => a.intent.kind === "inspect");
    const actual = f.store.claim(inspection.id, f.facts);
    assert.equal(actual.intent.original, hit);
    assert.equal(s.endpoint({ query: hit, now: expiry - 1 }).receipt, hit);
    const missing = s.endpoint({ query: actual.intent.original, now: expiry });
    assert.equal(missing.receipt, null);
    assert.deepEqual(missing.audit.map(row => row.intent.kind), ["start", "deliver"]);
    assert.equal(missing.audit[1].id, hit);
    for (const now of [expiry, expiry + 1, 60_000]) {
      f.facts.nowMs = now;
      const retry = f.apply("retry-" + now, { kind: "redeliver", action: hit, validUntilMs: expiry });
      assert.deepEqual(retry.actions, []);
      assert.deepEqual(f.tick("empty-" + now).actions, []);
      assert.equal(f.store.claim(hit, f.facts), undefined);
      assert.deepEqual(f.store.unresolved(f.facts), [
        { action: hit, target: "owner", task: "T", reason: "unknown", next: "reconcile" },
      ]);
      assert.deepEqual(f.store.read().graph.pending.filter(a => a.intent.kind !== "inspect").map(a => a.id), [hit]);
    }
    const proof = s.endpoint().audit;
    assert.deepEqual(proof, missing.audit);
    assert.equal(f.receipt(proof[1].id, "accepted").outcome, "applied");
    assert.deepEqual(f.store.read().graph.pending, []);
    assert.equal(f.store.read().graph.mail[0].delivery, "accepted");
    t.diagnostic(JSON.stringify({ scope, receiptExpired: true, signal: "SIGKILL", writes: proof.length }));
  }
});

test("15 a post-crash stop suppresses only the pending notification from the same committed image", async t => {
  for (let run = 1; run <= 3; run++) {
    const scope = "saved-result-" + run;
    const s = scenario(t, scope);
    const hit = await s.crash("after-result-commit");
    const summary = [];
    for (const stop of [false, true]) {
      const sender = join(s.dir, "sender-" + stop + ".db");
      const receiver = join(s.dir, "receiver-" + stop + ".db");
      copyFileSync(s.host, sender);
      copyFileSync(s.inbox, receiver);
      const f = s.open(sender);
      const before = f.store.recover(f.facts).graph;
      assert.equal(before.tasks[0].result, "PATCH");
      assert.deepEqual(before.pending.map(a => [a.id, a.state]), [[hit, "ready"]]);
      const [notice] = before.pending;
      assert.equal(notice.intent.kind, "deliver");
      if (stop) {
        const command = { kind: "stop", task: "T", epoch: 0 };
        assert.equal(f.apply("stop", command, "owner").outcome, "applied");
        assert.equal(f.apply("stop", command, "owner").outcome, "duplicate");
      } else s.deliver(f, notice, receiver);
      const restored = s.open(sender);
      assert.deepEqual(restored.store.recover(restored.facts).graph.pending, []);
      assert.equal(restored.store.claim(hit, restored.facts), undefined);
      assert.deepEqual(restored.tick("no-replay").actions, []);
      const { tasks, mail } = restored.store.read().graph;
      assert.deepEqual(tasks.map(row => [row.status, row.result]), [["succeeded", "PATCH"]]);
      assert.deepEqual(mail.map(m => m.delivery), [stop ? "suppressed" : "accepted"]);
      const effects = s.endpoint({}, receiver).audit.map(row => [row.intent.kind, row.body]);
      assert.deepEqual(effects, stop ? [["start", " patch "]] : [["start", " patch "], ["deliver", "PATCH"]]);
      summary.push({ stop, effects });
    }
    t.diagnostic(JSON.stringify({ scope, signal: "SIGKILL", summary }));
  }
});
