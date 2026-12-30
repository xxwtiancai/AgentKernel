import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, pressureCase } from "./cases.mjs";
import { compare, localClaim, pressure } from "./dispatch.mjs";
import { nextJob, give } from "./t3.mts";

for (const route of ["A", "B"]) {
  test("G4 " + route + " selects, conditionally reserves and claims the same Orca tasks", () => {
    evaluate(input => compare(route, input));
    assert.deepEqual(pressure(route, pressureCase.input), pressureCase.expected);
  });
}

test("OR05 the active start guard blocks a reservation or pending gate even when marked ready", () => {
  const task = { id: "review", run_id: "r", status: "ready" };
  const start = changes => localClaim({ ...task }, changes);
  assert.deepEqual(start({}), { priorFailures: 0 });
  assert.throws(() => start({ reserved: true }), RangeError);
  assert.throws(() => start({ gated: true }), RangeError);
  const prior = { id: "D", task_id: task.id, status: "failed", failure_count: 2 };
  const retry = { retryOf: prior.id, prior, latest: prior, worker: { state: "stopped" } };
  assert.deepEqual(start(retry), { priorFailures: 2 });
  assert.deepEqual(localClaim({ ...task, status: "blocked" }, retry), { priorFailures: 2 });
  assert.throws(() => start({ ...retry, latest: { ...prior, id: "new" } }), RangeError);
  assert.throws(() => start({ ...retry, worker: { state: "running" } }), RangeError);
  assert.throws(() => start({ ...retry, prior: { ...prior, status: "circuit_broken" } }), RangeError);
});

test("TC02 retry order, merged parent heads and scoped model windows are all honored", () => {
  const pending = [
    { id: "late", parent: "p", arrival: 3, parentTurn: 1, model: "small" },
    { id: "early", parent: "p", arrival: 1, parentTurn: 4, model: "small" },
    { id: "other", parent: "q", arrival: 2, parentTurn: 2, model: "large" },
    { id: "retry", parent: "x", grantOrder: 5, checkout: "tree", model: "small" },
    { id: "oldest", parent: "y", grantOrder: 3, checkout: "tree", model: "small" },
  ];
  const choose = (waiting, windows = []) => nextJob({ pending, modelResets: new Map(windows) }, new Set(waiting))?.id;
  assert.equal(choose([]), "oldest");
  assert.equal(choose(["tree"]), "other");
  assert.equal(choose(["tree"], [["scope", { model: { id: "seven_day_large" } }]]), "early");
  assert.equal(choose(["tree"], [["scope", { model: { id: "daily", modelIds: ["large", "small"] } }]]), undefined);
});

const place = (run_id, pool, size, state, paused = 0) => ({ run_id, pool, size, state, paused, name: pool });
const grants = places => give(places.map((row, seq) => ({ ...row, seq }))).map(r => r.run_id + "/" + r.pool);

// T3 WorkflowStore.test.ts:1011-1047. MIT in T3-LICENSE.txt.
test("A returning run cannot hold one pool while waiting for another", () => {
  const back = ["p", "q"].map(pool => place("a", pool, 1, "returning"));
  const blocker = place("y", "p", 1, "held");
  assert.deepEqual(grants([...back, blocker]), []);
  assert.deepEqual(grants([...back, blocker, place("y", "q", 1, "queued")]), ["y/q"]);
  assert.deepEqual(grants(back), ["a/p", "a/q"]);
});

test("T3 applies the smallest incumbent limit and skips paused requests", () => {
  const two = place("two", "p", 2, "held");
  const three = place("three", "p", 3, "back");
  const four = place("four", "p", 3, "queued");
  const exclusive = place("n", "p", 1, "queued");
  assert.deepEqual(grants([two, three, four, exclusive]), []);
  assert.deepEqual(grants([three, four, exclusive]), ["four/p"]);
  assert.deepEqual(grants([exclusive]), ["n/p"]);
  assert.deepEqual(grants([{ ...exclusive, paused: 1 }, four]), ["four/p"]);
});
