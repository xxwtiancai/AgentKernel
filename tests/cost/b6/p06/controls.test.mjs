import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "./judge.mjs";

function example(mode) {
  const lost = mode === "lost", retry = mode !== "normal";
  const pool = "p", pid = lost ? 2 : 1;
  const pending = [["ui"], ["ui"]];
  const base = { session: "session_ui", pool };
  const a = { ...base, wire: "first", item: "A", amount: 31 };
  const b = { ...base, wire: "second", item: "B", amount: 44 };
  const pages = [{ ids: [1], texts: ["Book A for 31 cents"], after: 1, more: true },
    { ids: [2], texts: ["Book B for 44 cents"], after: 2, more: false }];
  const final = { pool, pending: [[], []], pages };
  return JSON.parse(JSON.stringify({
    elapsedMs: 35, queued: { pid: 1, pool, pending, ids: [1, 1, 2],
      recipients: Array.from({ length: 3 }, () => ["frontend"]), unauthorized: true },
    completed: { ...final, pid }, reopened: { ...final, pid: 3 },
    restored: lost ? { pool, pending, pid } : null, total: 75,
    fault: lost ? { after: 1, signal: "SIGKILL", sender: 1, wire: "first" } : null,
    attempts: [
      { ...a, receiver: 4, sender: 1, pending, outcome: mode === "reject" ? "rejected" : "applied" },
      ...(retry ? [{ ...a, receiver: 5, sender: pid, pending, outcome: lost ? "duplicate" : "applied" }] : []),
      { ...b, receiver: 6, sender: pid, pending: [[], ["ui"]], outcome: "applied" },
    ],
    effects: [a, b],
  }));
}
for (const mode of ["normal", "lost", "reject"]) {
  test("F18 accept complete " + mode + " evidence", () => inspect(mode, example(mode)));
}
for (const [name, breakTrace] of Object.entries({
  extraEffect: t => t.effects.push(t.effects[0]), lostEffect: t => t.effects.shift(),
  staleSender: t => t.queued.unauthorized = false, differentId: t => t.attempts[1].wire = "changed",
  sameId: t => t.attempts[2].wire = "first", wrongScope: t => t.attempts[1].pool = "other",
  wrongActor: t => t.attempts[0].session = "session_api", wrongBody: t => t.attempts[1].amount++,
  earlyAck: t => t.restored.pending[0] = [], lostPending: t => t.attempts[0].pending.pop(),
  falseRestart: t => t.completed.pid = 1, missingCrash: t => t.fault = null,
  wrongEnd: t => t.reopened.pages.pop(), wrongTotal: t => t.total = 44,
  duplicateRecord: t => t.queued.ids[1]++, wrongOrder: t => t.attempts.reverse(),
  allUnknown: t => t.attempts.forEach(row => row.outcome = "unknown"),
  allRejected: t => t.attempts.forEach(row => row.outcome = "rejected"),
})) {
  test("F18 reject " + name, () => {
    const trial = example("lost");
    breakTrace(trial);
    assert.throws(() => inspect("lost", trial));
  });
}
