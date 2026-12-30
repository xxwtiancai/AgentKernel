import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDomain, createRoster, decide, updateRoster } from "agentkernel-scheduler/v2";

const scope = "build";
const host = "@host";
const tick = { kind: "tick" };
const subscribe = (id, source, more = {}) => ({
  kind: "subscribe", id, source, mode: "continuous", outcomes: ["succeeded", "failed"], limit: 2, ...more,
});

function harness(store, route = "queue") {
  let roster = createRoster(scope);
  let domain = createDomain(scope);
  let seq = 0;
  function admin(op) {
    roster = updateRoster(roster, op, { admin: true, scope, revision: roster.revision, nowMs: 1 });
  }
  function joinMember(id, generation, observe) {
    const permissions = [{ action: "report", target: id, generation }];
    if (id === "C") permissions.push({ action: "answer", target: "B", generation: 1 });
    for (const target of ["A", "B", "C", "owner"]) {
      if (target !== id) permissions.push({ action: "delegate", target, generation: 1 });
      if (observe && target !== id) permissions.push({ action: "observe", target, generation: 1 });
    }
    admin({ kind: "join", member: {
      id, role: id, instance: id + generation, generation, permissions, visibility: "managed",
      ...(id === "C" && { kind: "user" }),
    } });
  }
  for (const id of ["A", "B", "C", "owner"]) joinMember(id, 1, id !== "owner");
  const read = () => store ? store.read() : domain;
  const facts = (actor = host) => {
    const members = roster.members.filter(m => m.leftAtRevision === undefined);
    const caller = members.find(m => m.id === actor);
    const targets = Object.fromEntries(members.map(m => [m.id, { state: "idle", instance: m.instance,
      caps: { routes: m.id === "owner" ? [] : [route], cancel: true, dedup: true, lookup: true } }]));
    return { mode: "L2", namespace: "build", principal: actor, instance: caller?.instance ?? host,
      memberGeneration: caller?.generation, roster, authorized: true, generation: 1,
      policy: "local", nowMs: 1, capacity: 8, targets };
  };
  function send(actor, fact, id = String(++seq), context = facts(actor)) {
    const event = { scope, schema: 2, actor, id, fact };
    const result = store ? store.apply(event, context) : decide(domain, event, context);
    domain = result.next;
    return result;
  }
  function accept(action) {
    if (store) assert.ok(store.claim(action.id, facts()));
    assert.equal(send(host, { kind: "receipt", action: action.id, evidence: "accepted" }).outcome, "applied");
    return action.intent;
  }
  function run(...names) {
    for (const name of names) {
      send("owner", { kind: "submit", task: name, lane: name, input: name, to: "B", after: [] });
    }
    return send(host, tick).actions.filter(a => a.intent.kind === "start").map(accept);
  }
  function finish(turn, outcome = "succeeded") {
    const { target, attempt, grant } = turn;
    const report = { kind: "report", attempt, grant, outcome, result: turn.task + " result" };
    const committed = send(target, report);
    assert.equal(committed.outcome, "applied");
    send(host, { kind: "release", grant });
    return committed;
  }
  function replace(id) {
    admin({ kind: "leave", id });
    joinMember(id, 2, true);
  }
  return { send, accept, run, read, finish, replace, facts, reopen(next) { store = next; } };
}

test("R12 mutual subscriptions wake once for a real completion and never bounce the receipt", () => {
  const h = harness(undefined, "wake");
  h.send("A", subscribe("watch-b", "B"));
  h.send("B", subscribe("watch-a", "A"));
  const [left, right] = h.run("one", "two");
  h.finish(right);
  h.finish(left);
  const actions = h.send(host, tick).actions;
  assert.equal(actions.length, 1);
  const notice = h.accept(actions[0]);
  assert.equal(notice.kind, "start");
  assert.equal(notice.target, "A");
  assert.equal(notice.messageIds.length, 1);
  const mail = h.read().graph.mail.find(m => m.id === notice.messageIds[0]);
  const originals = h.read().graph.mail.filter(m => m.kind === "result");
  assert.equal(mail.kind, "note");
  assert.deepEqual(JSON.parse(mail.body).map(item => item.message), originals.map(m => m.id));
  assert.deepEqual(JSON.parse(mail.body).map(item => item.task), ["two", "one"]);
  h.finish(notice);
  assert.deepEqual(h.send(host, tick).actions, []);
  assert.equal(h.read().graph.mail.filter(m => m.to === "B").length, 0);
});

test("F09 a named tool request separates result batches without authorizing any action", () => {
  const h = harness();
  h.send("A", subscribe("s", "B"));
  const [first, second, tool] = h.run("one", "two", "tool");
  h.finish(first);
  const call = { task: tool.task, version: "1", attempt: tool.attempt, grant: tool.grant,
    invocation: "export", target: "repository", resource: "output", action: "write", paramsDigest: "version" };
  const command = { kind: "request", id: "explicit", call, to: "C", requested: "once", untilMs: 100 };
  const ctx = h.facts("B");
  ctx.approval = { scope, principal: "B", instance: ctx.instance, generation: ctx.generation,
    memberGeneration: ctx.memberGeneration, namespace: ctx.namespace, policy: ctx.policy,
    command, request: command, source: "worker", basis: "restricted", allowed: true, validUntilMs: 200 };
  const registration = h.send("B", { kind: "approval", command }, "request", ctx);
  assert.equal(registration.outcome, "applied");
  assert.deepEqual(registration.actions, []);
  h.finish(second);
  const actions = h.send(host, tick).actions;
  assert.equal(h.read().approvals[0].status, "pending");
  assert.deepEqual(actions.map(a => JSON.parse(h.read().graph.mail
    .find(m => m.id === a.intent.message).body).map(item => item.task)), [["one"], ["two"]]);
});

test("M05.3 approval and real questions separate result batches without answering either", () => {
  const h = harness();
  h.send("A", subscribe("watch-b", "B"));
  const [first, second, failing] = h.run("one", "two", "three");
  h.finish(first);
  h.send("owner", { kind: "submit", task: "publish", lane: "deploy", to: "B", input: "publish", after: [] });
  h.send("owner", { kind: "gate", task: "publish", id: "gate", to: "A", epoch: 0 });
  const question = { kind: "question", id: "Q", task: second.task, attempt: second.attempt,
    from: "B", to: "A", body: "Which file?" };
  const asked = h.send("B", { kind: "post", mail: question });
  assert.deepEqual(asked.actions.map(a => a.intent.message), ["Q"]);
  h.finish(second);
  h.finish(failing, "failed");
  const notices = h.send(host, tick).actions.map(a =>
    h.read().graph.mail.find(m => m.id === a.intent.message));
  assert.deepEqual(notices.map(m => JSON.parse(m.body).map(item => [item.task, item.outcome])),
    [[["one", "succeeded"]], [["two", "succeeded"]], [["three", "failed"]]]);
  const originals = h.read().graph.mail.filter(m => m.kind === "result");
  assert.equal(originals.length, 3);
  assert.deepEqual(notices.flatMap(m => JSON.parse(m.body).map(item => [item.task, item.attempt, item.message])),
    originals.map(m => [m.task, m.attempt, m.id]));
  assert.equal(h.read().gates[0].answer, undefined);
  assert.equal(h.read().graph.mail.some(m => m.kind === "answer"), false);
  assert.equal(h.read().graph.tasks.find(t => t.id === "publish").status, "blocked");
});

test("M05.3 once consumes only a matching completion and continuous batches have a strict limit", () => {
  const h = harness();
  h.send("A", subscribe("successes", "B", { outcomes: ["succeeded"] }));
  h.send("A", subscribe("first-failure", "B", { mode: "once", outcomes: ["failed"] }));
  const turns = h.run("a", "b", "c", "d", "e");
  for (const [index, turn] of turns.entries()) h.finish(turn, index >= 3 ? "failed" : "succeeded");
  const actions = h.send(host, tick).actions;
  const batches = actions.map(a => JSON.parse(h.read().graph.mail.find(m => m.id === a.intent.message).body));
  assert.deepEqual(batches.map(items => items.map(item => item.task)), [["a", "b"], ["c"], ["d"]]);
  for (const action of actions) h.accept(action);
  assert.deepEqual(h.send(host, tick).actions, []);
});

test("M05.3 subscriptions require live observation grants and cannot survive member replacement", () => {
  const h = harness();
  assert.throws(() => h.send("owner", subscribe("spy", "B")));
  assert.throws(() => h.send("A", subscribe("self", "A")));
  assert.throws(() => h.send("A", subscribe("empty", "B", { outcomes: [] })));
  assert.throws(() => h.send("A", subscribe("zero", "B", { limit: 0 })));
  const watch = subscribe("watch-b", "B");
  assert.equal(h.send("A", watch, "subscribe").outcome, "applied");
  assert.equal(h.send("A", watch, "subscribe").outcome, "duplicate");
  assert.throws(() => h.send("B", { kind: "unsubscribe", id: watch.id }));
  const [turn] = h.run("one");
  h.finish(turn);
  h.replace("A");
  assert.deepEqual(h.send(host, tick).actions, []);
  assert.equal(h.read().graph.mail.some(m => m.to === "A"), false);
});

test("M05.3 two observers independently merge successes without crossing a filtered failure or an explicit question", () => {
  const h = harness();
  for (const subscriber of ["A", "C"]) {
    h.send(subscriber, subscribe("watch-" + subscriber, "B", { outcomes: ["succeeded"], limit: 10 }));
  }
  const [one, two, failing, three, four] = h.run("1", "2", "fail", "3", "4");
  h.finish(one);
  h.finish(two);
  h.finish(failing, "failed");
  h.finish(three);
  const question = h.send("B", { kind: "post", mail: {
    kind: "question", task: four.task, attempt: four.attempt, id: "Q", from: "B", to: "A", body: "Release?",
  } });
  assert.deepEqual(question.actions.map(a => a.intent.message), ["Q"]);
  h.finish(four);
  const deliveries = h.send(host, tick).actions;
  assert.equal(deliveries.length, 6);
  for (const subscriber of ["A", "C"]) {
    const messages = deliveries.filter(a => a.intent.target === subscriber)
      .map(a => h.read().graph.mail.find(m => m.id === a.intent.message));
    assert.deepEqual(messages.map(m => JSON.parse(m.body).map(item => item.task)), [["1", "2"], ["3"], ["4"]]);
  }
});

test("M05.3 cancellation is an explicit filter and revoking an unclaimed wake returns its grant", () => {
  const h = harness(undefined, "wake");
  h.send("A", subscribe("cancel", "B", { outcomes: ["cancelled"] }));
  h.send("owner", { kind: "submit", task: "unused", lane: "work", to: "B", input: "check", after: [] });
  h.send("owner", { kind: "stop", task: "unused", epoch: 0 });
  const [action] = h.send(host, tick).actions;
  assert.equal(action.intent.kind, "start");
  assert.equal(action.intent.target, "A");
  h.send("A", { kind: "unsubscribe", id: "cancel" });
  const { graph } = h.read();
  assert.equal(graph.pending.length, 0);
  assert.equal(graph.attempts.some(a => a.grant), false);
  assert.deepEqual(h.send(host, tick).actions, []);
});

if (Number(process.versions.node.split(".")[0]) >= 24) {
  test("R12 a durable receiver observes one wake and no reply to a notification across two restarts", async t => {
    const { openStore } = await import("agentkernel-scheduler/sqlite");
    const dir = mkdtempSync(join(tmpdir(), "notification-"));
    const main = join(dir, "host.sqlite");
    const path = fileURLToPath(new URL("../store/durability-receiver.mjs", import.meta.url));
    const observe = request => JSON.parse(execFileSync(process.execPath, [path, join(dir, "device.sqlite")],
      { input: JSON.stringify(request), timeout: 5000, encoding: "utf8" }));
    let store = openStore(main, scope);
    t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
    const h = harness(store, "wake");
    const restart = () => {
      store.close();
      store = openStore(main, scope);
      h.reopen(store);
    };
    h.send("A", subscribe("from-b", "B"));
    h.send("B", subscribe("from-a", "A"));
    const [first, second] = h.run("first", "second");
    h.finish(second);
    h.finish(first);
    restart();
    const actions = h.send(host, tick).actions;
    assert.equal(actions.length, 1);
    const { id } = actions[0];
    const { intent } = store.claim(id, h.facts());
    assert.equal(intent.kind, "start");
    assert.equal(intent.target, "A");
    assert.equal(intent.messageIds.length, 1);
    const mail = h.read().graph.mail;
    const notice = mail.find(m => m.id === intent.messageIds[0]);
    const resultIds = mail.filter(m => m.kind === "result").map(m => m.id);
    assert.equal(resultIds.length, 2);
    const effect = { id, target: intent.target, items: JSON.parse(notice.body).map(item => item.message) };
    assert.deepEqual(observe({ effect, expiry: 100 }).audit, [{ id, target: "A", items: resultIds }]);
    assert.equal(h.send(host, { kind: "receipt", action: id, evidence: "accepted" }).outcome, "applied");
    h.finish(intent);
    restart();
    assert.deepEqual(h.send(host, tick).actions, []);
    assert.equal(store.claim(id, h.facts()), undefined);
    assert.deepEqual(observe({ query: id }), { audit: [effect], receipt: id });
    assert.equal(h.read().graph.mail.some(message => message.to === "B"), false);
  });

  test("M05.3 SQLite reopens a pending batch, then rechecks revocation before a delivery claim", async t => {
    const { openStore } = await import("agentkernel-scheduler/sqlite");
    const directory = mkdtempSync(join(tmpdir(), "subscriptions-"));
    const path = join(directory, "db");
    let store = openStore(path, scope);
    t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
    const h = harness(store);
    h.send("A", subscribe("watch", "B"));
    h.finish(h.run("one")[0]);
    store.close();
    store = openStore(path, scope);
    h.reopen(store);
    const [delivery] = h.send(host, tick).actions;
    assert.equal(delivery.intent.target, "A");
    h.send("A", { kind: "unsubscribe", id: "watch" });
    assert.equal(store.claim(delivery.id, h.facts()), undefined);
    assert.deepEqual(h.send(host, tick).actions, []);
    assert.equal(h.read().graph.mail.find(m => m.id === delivery.intent.message).delivery, "suppressed");
  });
}

if (Number(process.versions.node.split(".")[0]) >= 24) {
  async function stored(t, route) {
    const { openStore } = await import("agentkernel-scheduler/sqlite");
    const dir = mkdtempSync(join(tmpdir(), "stop-notice-"));
    const file = join(dir, "host.sqlite");
    let store = openStore(file, scope);
    t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
    const h = harness(store, route);
    h.send("A", subscribe("watch", "B"));
    return {
      ...h,
      claim: action => store.claim(action.id, h.facts()),
      stop: task => h.send("owner", { kind: "stop", task, epoch: 0 }),
      receipt: (action, evidence) => h.send(host, { kind: "receipt", action: action.id, evidence }),
      restart() {
        store.close();
        store = openStore(file, scope);
        h.reopen(store);
        store.recover(h.facts());
      },
    };
  }

  test("F06 a committed result survives stop and restart without waking a subscriber", async t => {
    const h = await stored(t, "wake");
    h.finish(h.run("done")[0]);
    assert.equal(h.stop("done").outcome, "applied");
    h.restart();
    assert.deepEqual(h.send(host, tick).actions, []);
    const { graph } = h.read();
    assert.equal(graph.tasks.find(task => task.id === "done").result, "done result");
    assert.equal(graph.mail.find(m => m.kind === "result").delivery, "suppressed");
    assert.equal(graph.mail.some(m => m.to === "A"), false);
    assert.equal(graph.attempts.some(a => a.grant), false);
  });

  for (const route of ["queue", "wake"]) {
    for (const issued of [false, true]) {
      test("F09 stopping one result preserves its sibling in a " +
          (issued ? "ready" : "pending") + " " + route + " batch after restart", async t => {
        const h = await stored(t, route);
        const [first, second] = h.run("one", "two");
        h.finish(first);
        h.finish(second);
        const retained = h.read().graph.mail.find(m => m.task === "one" && m.kind === "result");
        const previous = issued ? h.send(host, tick).actions[0] : null;
        if (issued) assert.ok(previous);
        assert.equal(h.stop("two").outcome, "applied");
        h.restart();
        if (previous) assert.equal(h.claim(previous), undefined);
        assert.equal(h.read().graph.attempts.some(a => a.grant), false);
        const actions = h.send(host, tick).actions;
        assert.equal(actions.length, 1);
        const [action] = actions;
        const mid = intent => intent.kind === "deliver" ? intent.message : intent.messageIds[0];
        const notice = h.read().graph.mail.find(m => m.id === mid(action.intent));
        assert.deepEqual(JSON.parse(notice.body),
          [{ task: "one", attempt: retained.attempt, message: retained.id, outcome: "succeeded" }]);
        if (previous) {
          assert.notEqual(mid(previous.intent), notice.id);
          assert.equal(h.receipt(previous, "accepted").outcome, "stale");
        }
        const delivered = h.accept(action);
        if (route === "wake") h.finish(delivered);
        assert.deepEqual(h.send(host, tick).actions, []);
        assert.equal(h.read().graph.mail.find(m => m.id === notice.id).delivery, "accepted");
      });
    }
  }

  for (const evidence of ["accepted", "rejected"]) {
    test("F06 an unknown mixed delivery waits for " + evidence + " evidence before any replacement", async t => {
      const h = await stored(t, "queue");
      const [first, second] = h.run("one", "two");
      h.finish(first);
      h.finish(second);
      const [prior] = h.send(host, tick).actions;
      assert.ok(h.claim(prior));
      h.restart();
      h.stop("one");
      h.restart();
      assert.deepEqual(h.send(host, { kind: "redeliver", action: prior.id, validUntilMs: 10 }).actions, []);
      assert.deepEqual(h.send(host, tick).actions, []);
      assert.equal(h.claim(prior), undefined);
      assert.equal(h.receipt(prior, evidence).outcome, "applied");
      const actions = h.send(host, tick).actions;
      assert.equal(actions.length, evidence === "accepted" ? 0 : 1);
      if (evidence === "rejected") {
        const [action] = actions;
        const notice = h.read().graph.mail.find(m => m.id === action.intent.message);
        const original = h.read().graph.mail.find(m => m.kind === "result" && m.task === "two");
        assert.deepEqual(JSON.parse(notice.body).map(item => item.message), [original.id]);
        h.accept(action);
      }
      assert.equal(h.receipt(prior, "accepted").outcome, "stale");
      assert.deepEqual(h.send(host, tick).actions, []);
    });
  }

  test("F09 stopping a ready retry cannot erase the original uncertain delivery", async t => {
    const h = await stored(t, "queue");
    const [a, b] = h.run("first", "second");
    h.finish(a);
    h.finish(b);
    const [prior] = h.send(host, tick).actions;
    assert.ok(h.claim(prior));
    h.restart();
    const retry = h.send(host, { kind: "redeliver", action: prior.id, validUntilMs: 10 });
    assert.deepEqual(retry.actions.map(a => a.id), [prior.id]);
    h.stop("first");
    h.restart();
    assert.equal(h.claim(prior), undefined);
    assert.deepEqual(h.send(host, tick).actions, []);
    assert.equal(h.receipt(prior, "accepted").outcome, "applied");
    assert.deepEqual(h.send(host, tick).actions, []);
  });
}
