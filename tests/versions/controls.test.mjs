import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "./judge.mjs";

const ask = { generation: 1, revision: 3, tasks: [["9007199254740993", "owner", "waiting"]],
  waits: [{ kind: "question", id: "币种" }], pending: [["ask", "ready", "deliver"]] };
const final = { status: "succeeded", result: "EUR 57", pending: 0,
  mail: [["question", "accepted"], ["answer", "accepted"], ["result", "accepted"]] };
const receipts = [
  { id: "start", kind: "start", target: "worker", generation: 1 },
  { id: "ask", kind: "deliver", target: "owner", generation: 2 },
  { id: "resume", kind: "resume", target: "worker", generation: 3 },
  { id: "notify", kind: "deliver", target: "owner", generation: 3 },
];
const valid = { original: ask, upgraded: { ...ask, generation: 2, revision: 4 },
  restored: { generation: 3, revision: 8, pending: [["resume", "ready", "resume"]] },
  resumeBeforeRollback: [["resume", "ready", "resume"]], receipts,
  effects: receipts.map((r, i) => ({ ...r, pid: i + 1, body: ["3 × 19", "Which currency?", "EUR", "EUR 57"][i] })),
  invoice: "EUR 57\n", final, reopened: final, interruptions: ["upgrade", "rollback"].map((kind, i) => ({
    kind, signal: "SIGKILL", pid: 10 + i, before: 3 + 4 * i, after: 4 + 4 * i, reopened: 3 + 4 * i,
  })) };

test("F18 detects damaged cutovers, missing observations and extra or misdirected effects", () => {
  inspect(valid, true);
  for (const change of [
    s => { s.upgraded.waits = []; },
    s => { s.restored.generation = 2; },
    s => { s.restored.pending[0][0] = "ask"; },
    s => { s.original.tasks[0][1] = "worker"; },
    s => { s.effects[1].target = "other"; },
    s => { s.effects[2].generation = 2; },
    s => { s.effects.push(s.effects[0]); },
    s => { s.effects.splice(2, 1); },
    s => { s.effects[3].body = "USD 57"; },
    s => { s.invoice = "EUR 57\nEUR 57\n"; },
    s => { s.reopened = { ...s.final, pending: 1 }; },
    s => { s.interruptions.pop(); },
    s => { s.interruptions[0].reopened++; },
  ]) {
    const sample = structuredClone(valid);
    change(sample);
    assert.throws(() => inspect(sample, true), assert.AssertionError);
  }
});
