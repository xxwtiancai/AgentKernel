import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openA2A } from "agentkernel-scheduler/a2a";

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "agentkernel-a2a-"));
  const journal = join(dir, "events.jsonl");
  const agent = fork(new URL("a2a-agent.mjs", import.meta.url), [journal], {
    execArgv: [], timeout: 30000, env: { GITHUB_ACTIONS: process.env.GITHUB_ACTIONS },
  });
  const exit = once(agent, "exit");
  const connections = [];
  t.after(async () => {
    if (agent.exitCode === null && !agent.signalCode) agent.kill();
    await exit;
    for (const db of connections) if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const [endpoint] = await Promise.race([once(agent, "message"), exit]);
  assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+\/api$/);
  const options = { endpoint, scope: "site", instance: "worker", generation: 1, principal: "editor",
    access: () => ({ authorized: true }) };
  function open(changes) {
    const db = new DatabaseSync(join(dir, "app.sqlite"));
    connections.push(db);
    return { db, client: openA2A(db, { ...options, ...changes }) };
  }
  async function control(update) {
    const ack = once(agent, "message");
    agent.send(update);
    const [reply] = await ack;
    assert.equal(reply, "updated");
  }
  const events = () => existsSync(journal) ? readFileSync(journal, "utf8").trim().split("\n").map(JSON.parse) : [];
  return { ...open(), open, events, control };
}

const send = (id, text, contextId) => ({ kind: "send", id, text, ...(contextId && { contextId }) });
const values = result => result.task.artifacts[0].parts[0].data;
const starts = fixture => fixture.events().filter(e => e.kind === "start");

test("M10.5 a refreshed card can withdraw streaming or the selected binding before admission", async t => {
  const h = await fixture(t);
  assert.deepEqual(await h.client.discover(), { version: "1.0", binding: "HTTP+JSON", streaming: true });
  await h.control({ streaming: false });
  await assert.rejects(h.client.send(send("sort", "sort 9 3"), { stream: true }), { code: "unsupported" });
  await h.control({ version: "0.3" });
  await assert.rejects(h.client.send(send("sort", "sort 9 3")), { code: "unsupported" });
  await h.control({ version: "1.0", requiredExtension: true });
  await assert.rejects(h.client.discover(), { code: "unsupported" });
  await h.control({ requiredExtension: false, wrongEndpoint: true });
  await assert.rejects(h.client.discover(), { code: "unsupported" });
  assert.deepEqual(starts(h), []);
});

test("M10.4 distinct tasks share a context and a completed task can only be revised as a new task", async t => {
  const h = await fixture(t);
  const summary = await h.client.send(send("one", "count alpha beta gamma"));
  assert.equal(summary.kind, "message");
  assert.equal(summary.message.parts[0].text, "3");
  const context = summary.message.contextId;
  const a = await h.client.send(send("two", "sort 11 1 4", context));
  const b = await h.client.send(send("three", "sort 12 9", context));
  assert.deepEqual(values(a), [1, 4, 11]);
  assert.deepEqual(values(b), [9, 12]);
  assert.equal(a.task.contextId, b.task.contextId);
  assert.notEqual(a.task.id, b.task.id);
  assert.equal(a.task.status.state, "TASK_STATE_COMPLETED");
  await assert.rejects(h.client.send({ kind: "input", operation: "two", id: "again", text: "3" }));
  const revise = { kind: "rework", operation: "two", text: "add 5", id: "v2" };
  await assert.rejects(h.client.send({ ...revise, artifactId: b.task.artifacts[0].artifactId }));
  const changed = await h.client.send({ ...revise, artifactId: a.task.artifacts[0].artifactId });
  assert.equal(changed.task.contextId, a.task.contextId);
  assert.notEqual(changed.task.id, a.task.id);
  assert.deepEqual(values(changed), [1, 4, 5, 11]);
  assert.deepEqual(h.client.read("two"), a);
  assert.deepEqual(h.events().filter(e => e.kind === "revision").map(e => e.prior), [a.task.id]);
});

test("M10.5 authorization and requested input resolve distinct interrupted states", async t => {
  const h = await fixture(t);
  const data = await h.client.send(send("input", "input 7 1"));
  const auth = await h.client.send(send("approve", "authorize 9 2"));
  assert.equal(data.task.status.state, "TASK_STATE_INPUT_REQUIRED");
  assert.equal(auth.task.status.state, "TASK_STATE_AUTH_REQUIRED");
  const response = { id: "answer", kind: "input", operation: "input", text: "5" };
  await assert.rejects(h.client.send({ ...response, operation: "approve" }));
  await assert.rejects(h.client.send({ ...response, kind: "authorization" }));
  const result = await h.client.send(response);
  assert.equal(result.task.id, data.task.id);
  assert.deepEqual(values(result), [1, 5, 7]);
  assert.deepEqual(h.client.read("input"), result);
  assert.deepEqual(await h.client.send(response), result);
  const answer = { kind: "authorization", operation: "approve", text: "continue", id: "confirmed" };
  const denied = h.open({ access: q => ({ authorized: q.action !== "authorization" }) });
  await assert.rejects(denied.client.send(answer), { code: "denied" });
  const approved = await h.client.send(answer);
  assert.equal(approved.task.id, auth.task.id);
  assert.deepEqual(values(approved), [2, 9]);
  assert.equal(h.events().filter(e => e.kind === "resume").length, 2);
});

test("P38 a lost stream keeps the original task, while a lost initial reply remains unknown", async t => {
  const h = await fixture(t);
  const job = send("round", "sort 8 9 2");
  const observer = [];
  const answer = await h.client.send(job, { stream: true, onEvent: e => observer.push(e) });
  assert.deepEqual(values(answer), [2, 8, 9]);
  assert.deepEqual(observer.map(e => Object.keys(e)[0]), ["task", "artifactUpdate", "statusUpdate"]);
  await h.control({ interrupt: true });
  const interrupted = send("cut", "sort 5 -1 7");
  const received = [];
  const lost = await h.client.send(interrupted, { stream: true, onEvent: e => received.push(e) });
  assert.equal(lost.kind, "unknown");
  assert.equal(lost.taskId, received[0].task.id);
  h.db.close();
  const restored = h.open().client;
  const recovered = await restored.refresh("cut");
  assert.equal(recovered.task.id, lost.taskId);
  assert.deepEqual(values(recovered), [-1, 5, 7]);
  assert.deepEqual(await restored.send(interrupted, { stream: true }), recovered);
  await h.control({ interrupt: false, loseReply: true });
  const unknown = send("orphan", "sort 99 1");
  assert.equal((await restored.send(unknown)).kind, "unknown");
  assert.equal((await restored.send(unknown)).kind, "unknown");
  assert.equal((await restored.refresh("orphan")).kind, "unknown");
  assert.deepEqual(starts(h).map(e => e.messageId), ["round", "cut", "orphan"]);
  t.diagnostic(JSON.stringify(h.events()));
});

test("P56 an evicted task is not a new assignment and the account, endpoint and generation cannot migrate", async t => {
  const h = await fixture(t);
  const request = send("waiting", "hold 6 2");
  const [a, b] = await Promise.all([h.client.send(request), h.open().client.send(request)]);
  const working = a.kind === "task" ? a : b;
  assert.equal(working.task.status.state, "TASK_STATE_WORKING");
  assert.equal(starts(h).length, 1);
  await assert.rejects(h.client.send({ ...request, text: "sort 7" }), { code: "conflict" });
  assert.throws(() => h.open({ principal: "stranger" }).client.read("waiting"));
  for (const changes of [{ generation: 2 }, { instance: "new" }]) {
    await assert.rejects(h.open(changes).client.send(request), { code: "stale" });
  }
  await h.control({ evict: working.task.id });
  assert.equal((await h.client.refresh("waiting")).kind, "unknown");
  assert.equal((await h.client.send(request)).kind, "unknown");
  assert.equal(starts(h).length, 1);
});

test("P38 cancellation checks authority and the exact tracked task, and waits for terminal evidence", async t => {
  const h = await fixture(t);
  const first = await h.client.send(send("left", "hold 2 5"));
  const second = await h.client.send(send("right", "hold 2 7", first.task.contextId));
  const restricted = h.open({ access: q => ({ authorized: q.action !== "cancel" }) });
  await assert.rejects(restricted.client.cancel("left"), { code: "denied" });
  assert.equal(h.events().filter(e => e.kind === "cancel").length, 0);
  assert.equal((await h.client.cancel("left")).task.status.state, "TASK_STATE_CANCELED");
  assert.equal((await h.client.cancel("left")).task.status.state, "TASK_STATE_CANCELED");
  assert.equal((await h.client.refresh("right")).task.id, second.task.id);
  assert.equal(h.client.read("right").task.status.state, "TASK_STATE_WORKING");
  assert.deepEqual(h.events().filter(e => e.kind === "cancel").map(e => e.task), [first.task.id]);
});

test("M10.4 freeze the request before discovery and reject a task injected on another context", async t => {
  const h = await fixture(t);
  const input = send("immutable", "sort 8 4");
  const pending = h.client.send(input);
  input.text = "sort 13 9";
  input.id = "replacement";
  const original = await pending;
  assert.deepEqual(values(original), [4, 8]);
  assert.deepEqual(starts(h).map(item => item.messageId), ["immutable"]);
  await h.control({ crossContext: true });
  const bad = send("next", "sort 10 3", original.task.contextId);
  assert.equal((await h.client.send(bad)).kind, "unknown");
  assert.equal((await h.client.send(bad)).kind, "unknown");
  assert.equal(starts(h).length, 2);
  const alternative = h.open({ endpoint: starts(h)[0].endpoint + "/other" }).client;
  await assert.rejects(alternative.send(send("immutable", "sort 8 4")), { code: "stale" });
});

test("M10.4 a crossed stream must stop at the last valid event and recheck the bound task", async t => {
  const h = await fixture(t);
  await h.control({ crossTask: true });
  const received = [];
  const result = await h.client.send(send("check", "sort 17 9"), { stream: true, onEvent: e => received.push(e) });
  assert.equal(result.kind, "unknown");
  assert.equal(result.taskId, received[0].task.id);
  assert.equal(received.length, 1);
  const refreshed = await h.client.refresh("check");
  assert.equal(refreshed.task.id, result.taskId);
  assert.deepEqual(values(refreshed), [9, 17]);
  assert.equal(starts(h).length, 1);
});
