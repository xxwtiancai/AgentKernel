import assert from "node:assert/strict";
import test from "node:test";
import { OrcaTasks, run } from "./orca.mjs";

// Adapted from stablyai/orca at 8a238481, decision-gate-resolution.test.ts:14-94.
// Copyright (c) 2026 Lovecast Inc. See ORCA-LICENSE.txt.
test("a replay after failure neither reopens the task nor replaces its first answer", () => {
  const store = new OrcaTasks();
  const task = store.createTask("review", "one");
  store.createGate("Q", task.id);
  assert.equal(store.resolveGate("Q", "yes"), "applied");
  assert.equal(task.status, "ready");
  task.status = "failed";
  assert.equal(store.resolveGate("Q", "yes"), "duplicate");
  assert.equal(store.resolveGate("Q", "no"), "conflict");
  assert.equal(store.gates.get("Q").resolution, "yes");
  assert.equal(task.status, "failed");
});

test("only the last open gate releases the task, and only to pending if a dependency remains", () => {
  const store = new OrcaTasks();
  store.createTask("code", "one");
  const task = store.createTask("review", "one", ["code"]);
  assert.equal(task.status, "pending");
  store.createGate("schema", task.id);
  store.createGate("rollout", task.id);
  store.resolveGate("rollout", "yes");
  assert.equal(task.status, "blocked");
  store.resolveGate("schema", "yes");
  assert.equal(task.status, "pending");
  store.complete("code");
  assert.equal(task.status, "ready");
});

test("opening or resolving another gate leaves completed work completed", () => {
  const store = new OrcaTasks();
  const task = store.createTask("review", "one");
  store.createGate("first", task.id);
  store.complete(task.id);
  store.createGate("later", task.id);
  assert.equal(task.status, "completed");
  store.resolveGate("first", "yes");
  store.resolveGate("later", "yes");
  assert.equal(task.status, "completed");
});

test("a dependency must exist in the same run, even if already complete", () => {
  const store = new OrcaTasks();
  store.createTask("code", "one");
  store.complete("code");
  assert.throws(() => store.createTask("review", "two", ["code"]), RangeError);
  assert.throws(() => store.createTask("review", "one", ["missing"]), RangeError);
  assert.equal(store.createTask("review", "one", ["code"]).status, "ready");
});

test("a repeated completion cannot replace another prerequisite or a real answer", () => {
  const observations = run([
    { kind: "complete", task: "tests" },
    { kind: "complete", task: "tests" },
    { kind: "progress", task: "code" },
    { kind: "complete", task: "code" },
    { kind: "answer", id: "Q", body: "" },
    { kind: "answer", id: "Q", body: "changed" },
  ]);
  assert.deepEqual(observations.map(row => row.advances), [0, 0, 0, 0, 1, 1]);
  assert.equal(observations[1].outcome, "duplicate");
  assert.deepEqual(observations.at(-1), { ready: true, advances: 1, answer: "", outcome: "conflict" });
  assert.throws(() => run([{ kind: "answer", id: "other", body: "" }]), RangeError);
});
