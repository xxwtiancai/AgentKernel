import assert from "node:assert/strict";

const progress = { kind: "progress", task: "code" };
const first = { kind: "complete", task: "tests" };
const last = { kind: "complete", task: "code" };
const answer = { kind: "answer", id: "Q", body: "review v1" };
const conflict = { ...answer, body: "review v2" };
const blocked = { ready: false, advances: 0, answer: null, outcome: "applied" };
const waiting = { ...blocked, answer: "review v1" };
const ready = { ...waiting, ready: true, advances: 1 };
const duplicate = { ...ready, outcome: "duplicate" };
const rejected = { ...ready, outcome: "conflict" };

export const cases = [
  {
    name: "answer before last dependency",
    input: [progress, first, answer, last, answer, answer, conflict],
    expected: [blocked, blocked, waiting, ready, duplicate, duplicate, rejected],
  },
  {
    name: "last dependency before answer",
    input: [progress, first, last, answer, answer, answer, conflict],
    expected: [blocked, blocked, blocked, ready, duplicate, duplicate, rejected],
  },
  {
    name: "replays cannot satisfy a missing dependency",
    input: [answer, first, progress, answer, answer, conflict, last],
    expected: [waiting, waiting, waiting, { ...waiting, outcome: "duplicate" },
      { ...waiting, outcome: "duplicate" }, { ...waiting, outcome: "conflict" }, ready],
  },
];

export function judge(actual) {
  assert.deepStrictEqual(actual, cases.map(({ name, expected }) => ({ name, observations: expected })));
}
