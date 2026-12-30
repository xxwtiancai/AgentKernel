import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openProject } from "agentkernel-scheduler/project";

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
