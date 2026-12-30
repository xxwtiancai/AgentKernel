import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDomain, decide } from "agentkernel-scheduler/v2";

const host = "@host";
const scope = "project";
const post = { kind: "post", mail: { kind: "note", id: "request", from: "sender", to: "reader", body: "review" } };
const facts = (principal = host, nowMs = 1, instance = "current") => ({
  principal, instance: principal, mode: "L2", namespace: "test", policy: "p", authorized: true,
  generation: 1, nowMs, capacity: 1, targets: {
    reader: { state: "idle", instance, caps: { routes: ["queue"], dedup: true, lookup: true, cancel: false } },
  },
});
const command = (id, fact, actor = host) => ({ schema: 2, scope, actor, id, fact });
const retry = action => ({ kind: "redeliver", action, validUntilMs: 100 });
const ack = (action, evidence, sendGeneration) => ({
  kind: "receipt", action, evidence, ...(sendGeneration === undefined ? {} : { sendGeneration }),
});

test("F13 a delayed rejection cannot retire a reauthorized delivery before its next claim", () => {
  const first = decide(createDomain(scope), command("post", post, "sender"), facts("sender"));
  const [action] = first.actions;
  const lost = decide(first.next, command("lost", ack(action.id, "unknown")), facts());
  const prepared = decide(lost.next, command("retry", retry(action.id)), facts());
  assert.equal(prepared.actions[0].id, action.id);
  const delayed = decide(prepared.next, command("late", ack(action.id, "rejected")), facts());
  assert.equal(delayed.outcome, "stale");
  assert.deepEqual(delayed.next, prepared.next);
  assert.deepEqual(delayed.actions, []);
  assert.equal(action.sendGeneration, 1);
  assert.equal(prepared.actions[0].sendGeneration, 2);
  const confirmed = decide(delayed.next, command("proof", ack(action.id, "accepted", 1)), facts());
  assert.equal(confirmed.outcome, "applied");
  assert.deepEqual(confirmed.next.graph.pending, []);
  assert.equal(confirmed.next.graph.mail[0].delivery, "accepted");
});

if (Number(process.versions.node.split(".")[0]) >= 24) {
  const { openStore } = await import("agentkernel-scheduler/sqlite");
  function open(t) {
    const dir = mkdtempSync(join(tmpdir(), "ak-delivery-"));
    const file = join(dir, "host.sqlite");
    let store = openStore(file, scope);
    t.after(() => {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const [original] = store.apply(command("submit", post, "sender"), facts("sender")).actions;
    const id = original.id;
    const first = store.claim(id, facts());
    assert.equal(first.state, "inflight");
    assert.equal(store.apply(command("lost", ack(id, "unknown")), facts()).outcome, "applied");
    return {
      id, first,
      reopen() { store.close(); store = openStore(file, scope); },
      read: () => store.read(),
      recover: () => store.recover(facts()),
      claim: (authority = facts()) => store.claim(id, authority),
      retry: key => store.apply(command(key, retry(id)), facts()),
      receipt: (key, evidence, generation, nowMs) => store.apply(command(key, ack(id, evidence, generation)), facts(host, nowMs)),
    };
  }

  test("F13 stale rejection and uncertainty cannot displace a newer SQLite claim", t => {
    const h = open(t);
    const [retry] = h.retry("resend").actions;
    assert.equal(retry.id, h.id);
    assert.deepEqual(retry.intent, h.first.intent);
    assert.equal(h.retry("resend").outcome, "duplicate");
    assert.equal(h.claim(facts(host, 100)), undefined);
    assert.equal(h.claim(facts(host, 10, "replacement")), undefined);
    const second = h.claim(facts(host, 99));
    assert.equal(second.state, "inflight");
    h.reopen();
    const before = h.read();
    for (const generation of [undefined, 0, 1, 3]) {
      for (const evidence of ["rejected", "unknown", "stopped"]) {
        const late = h.receipt(evidence + generation, evidence, generation);
        assert.equal(late.outcome, "stale");
        assert.deepEqual(late.actions, []);
        assert.deepEqual(h.read(), before);
        assert.equal(h.claim(), undefined);
      }
    }
    assert.equal(h.receipt("future", "accepted", 3).outcome, "stale");
    assert.deepEqual(h.read(), before);
    assert.equal(second.sendGeneration, 2);
    assert.equal(h.receipt("confirmed", "accepted", second.sendGeneration).outcome, "applied");
    assert.equal(h.receipt("confirmed", "accepted", second.sendGeneration).outcome, "duplicate");
    assert.deepEqual(h.read().graph.pending, []);
    assert.equal(h.read().graph.mail[0].delivery, "accepted");
  });

  test("F13 recovery keeps the send generation and makes current rejection actionable", t => {
    const h = open(t);
    h.retry("resend");
    assert.equal(h.claim().sendGeneration, 2);
    h.reopen();
    const recovered = h.recover();
    assert.equal(recovered.graph.mail[0].delivery, "unknown");
    assert.deepEqual(h.recover(), recovered);
    const [third] = h.retry("again").actions;
    assert.equal(third.id, h.id);
    assert.equal(h.claim().sendGeneration, 3);
    assert.equal(h.receipt("late", "rejected", 2).outcome, "stale");
    assert.equal(h.receipt("refused", "rejected", 3).outcome, "applied");
    assert.equal(h.read().graph.mail[0].delivery, "rejected");
    assert.deepEqual(h.read().graph.pending, []);
  });

  test("F13 positive proof of the original effect can still reconcile a claimed resend after expiry", t => {
    const h = open(t);
    h.retry("resend");
    assert.equal(h.claim().sendGeneration, 2);
    h.reopen();
    assert.equal(h.receipt("proof", "accepted", 1, 101).outcome, "applied");
    assert.equal(h.receipt("second-failed", "rejected", 2, 102).outcome, "stale");
    assert.equal(h.read().graph.mail[0].delivery, "accepted");
    assert.deepEqual(h.read().graph.pending, []);
    assert.equal(h.claim(), undefined);
  });
}
