import assert from "node:assert/strict";

const terminal = (terminal, reason) => ({ kind: "terminal", target: { terminal, ...(reason && { reason }) } });
const next = stateId => ({ kind: "next", stateId });
const unhandled = reason => ({ kind: "unhandled", reason });
const reject = { outcome: "reject" };

export const cases = [
  ["review", reject, {}, next("repair")],
  ["review", { outcome: "accepted" }, {}, terminal("done")],
  ["review", { outcome: "error" }, {}, terminal("done", "reported as data")],
  ["review", { outcome: "constructor" }, {}, terminal("done")],
  ["review", { engineResult: "error" }, {}, terminal("failed", "provider")],
  ["review", { engineResult: "timed_out" }, {}, terminal("cancelled", "expired")],
  ["review", { engineResult: "skipped" }, {}, terminal("cancelled", "skipped")],
  ["review", reject, { repair: 1 }, next("repair")],
  ["review", reject, { repair: 2 }, next("summary")],
  ["review", reject, { repair: 2, summary: 1 }, terminal("failed", "limit")],
  ["repair", { engineResult: "max_loops_exceeded" }, { summary: 1 }, terminal("failed", "limit")],
  ["summary", { engineResult: "error" }, {}, unhandled('step "summary" failed and has no on_error route')],
  ["summary", { engineResult: "timed_out" }, {}, unhandled('step "summary" timed out and has no on_timeout route')],
];

export function judge(actual) {
  assert.deepEqual(actual, cases.map(([state, ending, counts, transition]) => ({
    state, ending, counts,
    statuses: ["applied", "duplicate", "conflict", "applied", "duplicate"],
    dispatches: [0, 0, 0, 1, 0], transition,
  })));
}
