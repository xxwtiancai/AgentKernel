import assert from "node:assert/strict";

const job = (id, parent, extra = {}) => ({
  id, parent, priority: 0, model: "normal", checkout: parent, needs: { account: 1 }, ...extra,
});
const left = job("A", "left");
const right = job("B", "right", { priority: 5 });
const pair = [left, right];
const one = { account: 1 };
const result = (started, held = started.length, extra = {}) => ({
  started, used: { account: held, ...extra },
});
const casesForOrder = ["fifo", "priority"].map((policy, index) => {
  const [first, second] = index ? ["B", "A"] : ["A", "B"];
  return {
    name: "C06 " + policy,
    input: { policy, limits: one, jobs: pair, steps: [{}, { release: [first] }] },
    expected: [result([first]), result([second])],
  };
});
const ids = parent => Array.from({ length: 100 }, (_, i) => parent + (i + 1));
const [a, b] = [ids("A"), ids("B")];
const turns = a.flatMap((id, i) => [id, b[i]]);

export const cases = [
  ...casesForOrder,
  {
    name: "C06 explicit selection never falls back",
    input: { policy: "priority", limits: one, jobs: pair, steps: [
      { named: "A", denied: ["A"] }, { named: "A" }, { release: ["A"], named: "B" },
    ] },
    expected: [result([]), result(["A"]), result(["B"])],
  },
  {
    name: "R01 two places go to separate parents",
    input: { policy: "fair", limits: { account: 2 },
      jobs: [left, job("A2", "left"), job("A3", "left"), right], steps: [{ budget: 2 }] },
    expected: [result(["A", "B"])],
  },
  {
    name: "C03 failed reservation preserves the next turn",
    input: { policy: "fair", limits: one, jobs: pair, steps: [{ conflict: ["A"] }, {}, { release: ["A"] }] },
    expected: [result([]), result(["A"]), result(["B"])],
  },
  {
    name: "C03 a second resource can block an otherwise eligible parent",
    input: { policy: "fair", limits: { account: 4, tree: 2 },
      jobs: [job("A", "left", { needs: { account: 3, tree: 2 } }),
        job("B", "right", { needs: { account: 1, tree: 1 } }), job("C", "third")],
      steps: [{}, {}, { release: ["A"] }, { release: ["A"] }] },
    expected: [result(["A"], 3, { tree: 2 }), result(["C"], 4, { tree: 2 }),
      result(["B"], 2, { tree: 1 }), result([], 2, { tree: 1 })],
  },
  {
    name: "TC02 model and checkout restrictions expire independently",
    input: { policy: "fair", limits: one, jobs: [
      job("A", "left", { model: "large" }), right, job("C", "left"),
    ], steps: [{ blockedModels: ["large"], waiting: ["right"] },
      { release: ["C"], blockedModels: ["large"] }, { release: ["B"] }] },
    expected: [result(["C"]), result(["B"]), result(["A"])],
  },
  {
    name: "OR05 current authority precedes ranking",
    input: { policy: "priority", limits: one, jobs: pair, steps: [
      { denied: ["B"] }, { release: ["A"] },
    ] },
    expected: [result(["A"]), result(["B"])],
  },
  {
    name: "C03 two continuously eligible parents",
    input: { policy: "fair", limits: one,
      jobs: [...a.map(id => job(id, "left")), ...b.map(id => job(id, "right"))],
      steps: turns.map((_, i) => i ? { release: [turns[i - 1]] } : {}) },
    expected: turns.map(id => result([id])),
  },
];

export function judge(observations) {
  assert.deepEqual(observations, cases.map(({ name, expected }) => ({ name, observations: expected })));
}

export function evaluate(run) {
  const observed = cases.map(({ name, input }) => ({ name, observations: run(structuredClone(input)) }));
  judge(observed);
  return observed;
}

export const pressureCase = {
  input: [
    { kind: "launch", nowMs: 5, recent: 0 },
    { kind: "limited", nowMs: 10, untilMs: 1_000, recent: 3 },
    { kind: "success", nowMs: 30_006, launchedAtMs: 5, acceptedAtMs: 6 },
    { kind: "launch", nowMs: 30_007, recent: 0 },
    { kind: "success", nowMs: 60_008, launchedAtMs: 30_007, acceptedAtMs: 30_008 },
  ],
  expected: [null, 1, 1, 1, 2],
};
