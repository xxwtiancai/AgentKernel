import assert from "node:assert/strict";
import test from "node:test";
import { resolveTransition } from "agentkernel-scheduler/v2";

const done = { terminal: "done" };
const failed = { terminal: "failed", reason: "runtime" };
const timedOut = { terminal: "cancelled", reason: "late" };
const states = {
  review: {
    id: "review", on: { reject: { next: "edit" }, error: { next: "edit" }, "*": done },
    onError: failed, onTimeout: timedOut, onSkipped: { next: "summary" },
  },
  edit: { id: "edit", on: { ok: { next: "review" } }, maxLoops: 2, onMaxLoopsExceeded: { next: "summary" } },
  summary: { id: "summary", on: { "*": done }, maxLoops: 1, onMaxLoopsExceeded: failed },
};

test("M13.1 a business rejection, an execution failure and a timeout from one state have separate routes", () => {
  const resolve = ending => resolveTransition(states, "review", ending);
  assert.deepEqual(resolve({ outcome: "reject" }), { kind: "next", stateId: "edit" });
  assert.deepEqual(resolve({ outcome: "error" }), { kind: "next", stateId: "edit" });
  assert.deepEqual(resolve({ outcome: "accepted" }), { kind: "terminal", target: done });
  assert.deepEqual(resolve({ engineResult: "error" }), { kind: "terminal", target: failed });
  assert.deepEqual(resolve({ engineResult: "timed_out" }), { kind: "terminal", target: timedOut });
  assert.deepEqual(resolve({ engineResult: "skipped" }), { kind: "next", stateId: "summary" });
  for (const engineResult of ["error", "timed_out", "skipped"]) {
    assert.equal(resolveTransition(states, "summary", { engineResult }).kind, "unhandled");
  }
});

test("M13.5 loop counts belong to the destination and resolving a replay cannot consume them", () => {
  const counts = Object.freeze({ edit: 2, summary: 1 });
  const before = structuredClone(states);
  const go = visits => resolveTransition(states, "review", { outcome: "reject" }, visits);
  assert.deepEqual(go({ edit: 1, review: 9 }), { kind: "next", stateId: "edit" });
  assert.deepEqual(go({ edit: 2 }), { kind: "next", stateId: "summary" });
  assert.deepEqual(go(counts), { kind: "terminal", target: failed });
  assert.deepEqual(go(counts), { kind: "terminal", target: failed });
  assert.deepEqual(resolveTransition(states, "edit", { engineResult: "max_loops_exceeded" }, counts),
    { kind: "terminal", target: failed });
  assert.deepEqual(states, before);
});

test("M13.2 no execution result, missing destination or exhausted fallback chain can imply success", () => {
  const cycle = {
    a: { id: "a", on: { go: { next: "b" } }, maxLoops: 1, onMaxLoopsExceeded: { next: "b" } },
    b: { id: "b", on: {}, maxLoops: 1, onMaxLoopsExceeded: { next: "a" } },
  };
  assert.equal(resolveTransition(cycle, "a", { outcome: "go" }, { a: 1, b: 1 }).kind, "unhandled");
  assert.equal(resolveTransition({ a: cycle.a }, "a", { outcome: "go" }).kind, "unhandled");
  assert.equal(resolveTransition(states, "unknown", { engineResult: "error" }).kind, "unhandled");
  for (const ending of [{}, { outcome: "ok", engineResult: "error" }, { engineResult: "unexpected" },
    { outcome: "ok", extra: "accepted" }, { outcome: "" }, { outcome: null }, { engineResult: "constructor" }]) {
    assert.throws(() => resolveTransition(states, "review", ending), TypeError);
  }
  for (const edit of [-1, 0.5, "0", Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => resolveTransition(states, "review", { outcome: "reject" }, { edit }), RangeError);
  }
});

test("Only declared routes and state IDs can be followed, even for object property names", () => {
  const ending = { outcome: "constructor" };
  assert.deepEqual(resolveTransition(states, "summary", ending), { kind: "terminal", target: done });
  const start = { id: "first", on: { constructor: { next: "toString" } } };
  assert.equal(resolveTransition({ first: start }, "first", ending).kind, "unhandled");
  const target = { terminal: "done", outputs: { grade: { kind: "literal", value: 42 } } };
  const all = { first: start, toString: { id: "toString", maxLoops: 1, on: {}, onMaxLoopsExceeded: target } };
  assert.deepEqual(resolveTransition(all, "first", ending), { kind: "next", stateId: "toString" });
  const result = resolveTransition(all, "first", ending, { toString: 1 });
  assert.deepEqual(result, { kind: "terminal", target });
  result.target.outputs.grade.value = -1;
  assert.equal(target.outputs.grade.value, 42);
  for (const bad of [{ terminal: "succeeded" }, { next: "edit", terminal: "done" }, {}, null]) {
    assert.throws(() => resolveTransition({ first: { id: "first", on: { constructor: bad } } }, "first", ending), TypeError);
  }
});

test("Large bounded routing chains do not consume the JavaScript call stack", () => {
  const graph = {}, visits = {};
  for (let i = 0; i < 12000; i++) {
    const id = String(i);
    graph[id] = { id, on: { ok: { next: "1" } }, maxLoops: 1,
      onMaxLoopsExceeded: i === 11999 ? done : { next: String(i + 1) } };
    visits[id] = 1;
  }
  assert.deepEqual(resolveTransition(graph, "0", { outcome: "ok" }, visits), { kind: "terminal", target: done });
});
