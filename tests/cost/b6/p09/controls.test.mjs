import assert from "node:assert/strict";
import test from "node:test";
import { expected, inspect } from "./judge.mjs";

function rows(mode) {
  return expected(mode).map(([step, response, observed], i) => ({
    step, response, observed: structuredClone(observed), readOnly: step === "failed-write", pid: 100 + i,
    status: step === "interrupted" ? null : 0, signal: step === "interrupted" ? "SIGKILL" : null,
  }));
}

test("F18 accept controls for all three external effect sequences", () => {
  for (const mode of ["normal", "blocked", "lost"]) inspect(mode, rows(mode));
});

for (const [name, mutate] of Object.entries({
  lostReservation: r => { r[2].observed.workspace = null; },
  falseYield: r => { r[2].observed.slot = "billing"; },
  overlap: r => { r[1].observed.calls.push("price"); },
  skippedWriteFault: r => { r[3].readOnly = false; },
  falseSuccess: r => { r[3].response = "settled"; },
  missingResult: r => { r[3].observed.result = null; },
  lostReceipt: r => { r[7].observed.receipt = null; },
  wrongAttempt: r => { r[7].observed.receipt.attempt = "pick-0"; },
  wrongBackend: r => { r[7].observed.receipt.backend = "mirror"; },
  earlyLaunch: r => { r[4].observed.calls.push("export"); },
  doubleExecution: r => { r[7].observed.calls.push("price"); },
  wrongOwner: r => { r[8].response = "done"; },
  extraExport: r => { r.at(-1).observed.calls.push("export"); },
  badBytes: r => { r.at(-1).observed.output = "invoice-358 EUR 15.5\n"; },
  duplicateProcess: r => { r[5].pid = r[2].pid; },
  incomplete: r => { r.pop(); },
})) {
  test("F18 reject " + name, () => {
    const trace = rows("blocked");
    mutate(trace);
    assert.throws(() => inspect("blocked", trace), assert.AssertionError);
  });
}

test("F18 a clean exit cannot count as the interrupted publication", () => {
  const trace = rows("lost");
  Object.assign(trace[3], { status: 0, signal: null });
  assert.throws(() => inspect("lost", trace), assert.AssertionError);
});
