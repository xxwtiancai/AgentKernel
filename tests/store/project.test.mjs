import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openProject } from "agentkernel-scheduler/project";
import { createRoster, updateRoster } from "agentkernel-scheduler/v2";

const task = { kind: "submit", task: "book", lane: "editor", to: "writer", input: "pages", after: [] };
const report = { kind: "report", outcome: "succeeded", result: "draft" };
const accepted = { kind: "receipt", evidence: "accepted" };

function local(t, execute, acceptAnswer) {
  const dir = mkdtempSync(join(tmpdir(), "local-project-"));
  const caps = { routes: ["queue"], dedup: true, cancel: true, lookup: true };
  const targets = { editor: { caps, state: "idle" }, writer: { caps, state: "idle", instance: "first" } };
  const context = { owners: ["editor"], capacity: 1, nowMs: 10, targets };
  const projects = [];
  t.after(() => {
    for (const project of projects) project.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const open = () => {
    const project = openProject(join(dir, "desk.db"), { scope: "desk", context, execute, acceptAnswer });
    projects.push(project);
    return project;
  };
  return { open, context };
}

test("Local workers drain committed actions once and keep their claims private", async t => {
  const received = [];
  const { open } = local(t, (action, state) => {
    const { intent } = action;
    if (intent.kind === "deliver") {
      received.push([intent.target, state.mail.find(m => m.id === intent.message).body]);
      return accepted;
    }
    intent.grant = "injected";
    state.tasks[0].owner = "other";
    return report;
  });
  const first = open();
  assert.equal(first.send("editor", "submit", task), "applied");
  assert.equal(await first.drain(1), 1);
  assert.equal(first.read().tasks[0].result, "draft");
  first.close();
  const next = open();
  assert.equal(next.send("editor", "submit", task), "duplicate");
  assert.throws(() => next.send("editor", "submit", { ...task, input: "different" }), { code: "conflict" });
  assert.equal(await next.drain(), 1);
  assert.equal(await next.drain(), 0);
  assert.deepEqual(received, [["editor", "draft"]]);
  assert.equal(next.read().attempts[0].grant, undefined);
});

test("A stale endpoint cannot claim or settle a different worker's turn", async t => {
  let calls = 0;
  const { open, context } = local(t, () => {
    calls++;
    context.targets.writer.instance = "second";
    return report;
  });
  const project = open();
  project.send("editor", "submit", task);
  const [action] = project.read().pending;
  context.targets.writer.instance = "second";
  assert.equal(await project.run(action.id), false);
  assert.equal(calls, 0);
  context.targets.writer.instance = "first";
  await assert.rejects(project.run(action.id), { code: "stale" });
  assert.equal(project.read().tasks[0].result, undefined);
  assert.equal(project.read().tasks[0].status, "uncertain");
  assert.equal(await project.run(action.id), false);
  assert.equal(calls, 1);
});

test("Removing an owner's right to dispatch blocks the pending turn before any callback", async t => {
  const seen = [];
  const { open, context } = local(t, action => {
    seen.push(action.intent.target);
    return report;
  });
  const project = open();
  project.send("editor", "submit", task);
  const [start] = project.read().pending;
  context.owners = [];
  assert.equal(await project.run(start.id), false);
  assert.deepEqual(seen, []);
  context.owners.push("editor");
  const editor = context.targets.editor;
  delete context.targets.editor;
  assert.equal(await project.run(start.id), false);
  context.targets.editor = editor;
  context.capacity = 0;
  assert.equal(await project.run(start.id), false);
  assert.deepEqual(seen, []);
  context.capacity = 1;
  assert.equal(await project.run(start.id), true);
  assert.deepEqual(seen, ["writer"]);
});

test("A generated answer obeys the same application check as a direct reply", async t => {
  const { open, context } = local(t, action => action.intent.target === "writer"
    ? { kind: "park", open: [{ kind: "question", id: "Q", to: "editor", body: "edition?" }],
      waitFor: [{ kind: "question", id: "Q" }] }
    : report, (work, answer) => work.input === answer.body);
  context.targets.editor.caps.routes = ["wake"];
  const project = open();
  project.send("editor", "submit", task);
  await assert.rejects(project.drain());
  assert.equal(project.read().tasks[0].status, "waiting");
  assert.equal(project.read().mail.some(m => m.kind === "answer"), false);
});

test("A lost response retains its grant until explicit recovery evidence arrives", async t => {
  const entered = Promise.withResolvers();
  const wait = Promise.withResolvers();
  const { open } = local(t, () => {
    entered.resolve();
    return wait.promise;
  });
  const project = open();
  project.send("editor", "submit", task);
  const [start] = project.read().pending;
  const result = project.run(start.id);
  await entered.promise;
  try {
    assert.throws(() => project.close());
    assert.throws(() => project.recover());
    const peer = open();
    assert.equal(await peer.run(start.id), false);
    assert.equal(peer.read().tasks[0].status, "active");
  } finally {
    wait.reject(new Error("lost"));
  }
  await assert.rejects(result);
  project.close();
  const restored = open();
  assert.equal(restored.recover().tasks[0].status, "uncertain");
  assert.equal(restored.read().attempts[0].grant, start.intent.grant);
  restored.send("@host", "confirm", { ...accepted, action: start.id });
  assert.equal(restored.read().tasks[0].status, "active");
  assert.equal(restored.read().tasks[0].result, undefined);
});

test("A worker cannot invoke host operations or settle another task using an action response", async t => {
  const { open } = local(t, () => ({ ...report, attempt: "other" }));
  const project = open();
  assert.throws(() => project.send("writer", "submit", task));
  assert.throws(() => project.send("writer", "tick", { kind: "tick" }));
  project.send("editor", "submit", task);
  const [start] = project.read().pending;
  await assert.rejects(project.run(start.id), TypeError);
  assert.equal(project.read().tasks[0].status, "uncertain");
  assert.equal(project.read().tasks[0].result, undefined);
});

for (const decision of ["reject", "approve"]) {
  test("F15 a successful review can explicitly " + decision + " a specific version", async t => {
    const calls = [];
    const { open } = local(t, ({ intent }) => {
      if (intent.kind === "deliver") return accepted;
      calls.push(intent.task);
      return report;
    });
    const first = open();
    first.send("editor", "submit", { ...task, version: "draft-2" });
    const [{ intent: { attempt, grant } }] = first.read().pending;
    for (const [name, condition] of [["summary", "verdict"], ["print", "approved"]]) {
      first.send("editor", name, { ...task, task: name, requires: [{ task: "book", condition, version: "draft-2" }] });
    }
    await first.drain();
    assert.deepEqual(calls, ["book"]);
    const verdict = { kind: "verdict", version: "draft-2", task: "book", attempt, grant, decision };
    assert.equal(first.send("writer", "old", { ...verdict, version: "draft-1" }), "stale");
    assert.equal(first.send("editor", "wrong", verdict), "stale");
    assert.equal(first.send("writer", "choice", verdict), "applied");
    first.close();
    const next = open();
    assert.equal(next.send("writer", "choice", verdict), "duplicate");
    assert.throws(() => next.send("writer", "changed",
      { ...verdict, decision: decision === "approve" ? "reject" : "approve" }), { code: "conflict" });
    await next.drain();
    assert.deepEqual(next.read().reviews.map(r => [r.task, r.version, r.decision]), [["book", "draft-2", decision]]);
    assert.deepEqual(calls, decision === "approve" ? ["book", "summary", "print"] : ["book", "summary"]);
  });
}

const watch = (id, source) => ({ kind: "subscribe", source, id, outcomes: ["succeeded"], limit: 2, mode: "continuous" });

function subscriptions(t, execute, route = "wake") {
  const { open, context } = local(t, execute);
  const caps = context.targets.writer.caps;
  context.targets.editor.caps = { ...caps, routes: [] };
  context.targets.writer.caps = { ...caps, routes: ["wake"] };
  context.targets.reader = { state: "idle", caps: { ...caps, routes: [route] } };
  context.roster = createRoster("desk");
  function update(command) {
    context.roster = updateRoster(context.roster, command,
      { admin: true, scope: "desk", nowMs: context.nowMs, revision: context.roster.revision });
  }
  function join(name, generation = 1) {
    const peer = name === "writer" ? "reader" : "writer";
    const permissions = [{ action: "delegate", target: peer, generation: 1 }];
    if (name !== "editor") {
      permissions.push({ action: "observe", target: peer, generation: 1 }, { action: "report", target: name, generation });
    }
    update({ kind: "join", member: {
      id: name, instance: context.targets[name].instance ?? name, role: name, visibility: "managed", generation, permissions,
    } });
  }
  for (const name of ["editor", "writer", "reader"]) join(name);
  return { open, context, replace(name) { update({ kind: "leave", id: name }); join(name, 2); } };
}

test("R12 a real mutual subscription wakes one reader and never bounces its reply", async t => {
  const executed = [];
  const { open } = subscriptions(t, ({ intent }) => {
    executed.push(intent.target);
    return report;
  });
  const first = open();
  assert.throws(() => first.send("editor", "observe", watch("no-access", "writer")));
  first.send("reader", "read", watch("read", "writer"));
  first.send("writer", "write", watch("write", "reader"));
  assert.throws(() => first.send("writer", "not-owner", { kind: "unsubscribe", id: "read" }));
  first.send("editor", "submit", task);
  await first.drain(1);
  first.close();
  const next = open();
  const [notice] = next.read().pending;
  assert.equal(notice.intent.kind, "start");
  assert.equal(notice.intent.target, "reader");
  const original = next.read().mail.find(m => m.kind === "result");
  const { rules, batches } = next.read().subscriptions;
  assert.equal(rules.length, 2);
  assert.deepEqual(batches.map(b => [b.subscription, b.items.map(i => i.message)]), [["read", [original.id]]]);
  assert.deepEqual(notice.intent.messageIds, [batches[0].id]);
  await next.drain();
  next.send("@host", "idle", { kind: "tick" });
  assert.equal(await next.run(notice.id), false);
  assert.deepEqual(next.read().pending, []);
  assert.equal(next.read().mail.filter(m => m.kind === "result").length, 1);
  assert.deepEqual(executed, ["writer", "reader"]);
});

for (const mode of ["unsubscribe", "replace reader", "replace writer"]) {
  test("R12 must suppress an unclaimed notification after " + mode, async t => {
    const executed = [];
    const { open, replace } = subscriptions(t, ({ intent }) => {
      executed.push(intent.target);
      return report;
    });
    const project = open();
    project.send("reader", "watch", watch("read", "writer"));
    project.send("editor", "submit", task);
    await project.drain(1);
    const [notice] = project.read().pending;
    if (mode === "unsubscribe") project.send("reader", "drop", { kind: "unsubscribe", id: "read" });
    else replace(mode.split(" ")[1]);
    assert.equal(await project.run(notice.id), false);
    project.send("@host", "reconcile", { kind: "tick" });
    assert.equal(project.read().subscriptions.batches[0].state, "suppressed");
    assert.equal(project.read().attempts.some(a => a.grant), false);
    assert.deepEqual(project.read().pending, []);
    assert.deepEqual(executed, ["writer"]);
  });
}

test("R10 R12 only a supported lookup may settle an unknown notice in the original inbox", async t => {
  const calls = [];
  const { open, context } = subscriptions(t, ({ intent }) => {
    calls.push(intent.kind);
    if (intent.kind === "start") return report;
    return intent.kind === "deliver" ? { kind: "receipt", evidence: "unknown" } : accepted;
  }, "queue");
  const desk = open();
  desk.send("reader", "watch", watch("read", "writer"));
  desk.send("editor", "submit", task);
  await desk.drain(2);
  const unknown = desk.read().pending.find(a => a.state === "unknown");
  const lookup = desk.read().pending.find(a => a.intent.kind === "inspect");
  assert.equal(lookup.intent.original, unknown.id);
  context.targets.reader.caps.lookup = false;
  assert.equal(await desk.run(lookup.id), false);
  context.targets.reader.caps.lookup = true;
  assert.equal(await desk.run(lookup.id), true);
  const note = desk.read().mail.find(m => m.id === unknown.intent.message);
  assert.equal(note.delivery, "accepted");
  assert.equal(await desk.run(unknown.id), false);
  assert.deepEqual(desk.read().pending, []);
  assert.deepEqual(calls, ["start", "deliver", "inspect"]);
});

test("A project cannot infer observation rights from membership in the target list", t => {
  const { open } = local(t, () => report);
  const project = open();
  assert.throws(() => project.send("editor", "unauthorized", watch("read", "writer")));
  assert.equal(project.read().subscriptions, undefined);
});
