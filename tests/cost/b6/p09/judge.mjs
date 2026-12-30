import assert from "node:assert/strict";

export const trials = ["normal", "blocked", "lost", "normal", "blocked", "lost", "normal", "blocked", "lost",
  "normal", "normal"];
const proof = { task: "invoice-358", attempt: "pick-1", backend: "warehouse", cents: 1550 };
const answer = "invoice-358 EUR 15.50\n";

export function expected(mode) {
  assert.ok(trials.includes(mode));
  const parent = { workspace: "billing", slot: "billing", calls: ["open"], result: null, receipt: null, output: null };
  const yielded = { ...parent, slot: null };
  const active = { ...yielded, slot: "warehouse", calls: ["open", "price", ...(mode === "blocked" ? ["write-denied"] : [])], result: proof };
  const held = { ...active, receipt: proof };
  const ready = { ...held, slot: null };
  const done = { ...ready, calls: [...ready.calls, "export"], workspace: null, output: answer };
  return [
    ["begin", "running", parent],
    ["busy", "busy", parent],
    ["yield", "waiting", yielded],
    ...(mode === "blocked" ? [
      ["failed-write", "unknown", active],
      ["premature", "waiting", active],
      ["crossed", "denied", { ...active, receipt: { ...proof, backend: "mirror" } }],
      ["old-attempt", "denied", { ...active, receipt: { ...proof, attempt: "pick-0" } }],
      ["repair", "settled", ready],
    ] : mode === "lost" ? [
      ["interrupted", null, held],
      ["repair", "settled", ready],
    ] : [["child", "settled", ready]]),
    ["outsider", "denied", ready],
    ["resume", "done", done],
    ["replay", "duplicate", done],
  ];
}

export function inspect(mode, trace) {
  const states = expected(mode);
  assert.equal(trace.length, states.length);
  const pids = new Set();
  for (const [index, row] of trace.entries()) {
    const [step, response, state] = states[index];
    assert.equal(row.step, step);
    assert.ok(Number.isSafeInteger(row.pid) && row.pid > 1 && !pids.has(row.pid));
    pids.add(row.pid);
    assert.deepEqual([row.status, row.signal], step === "interrupted" ? [null, "SIGKILL"] : [0, null]);
    assert.equal(row.response, response);
    assert.deepEqual(row.observed, state);
    assert.equal(row.readOnly, step === "failed-write");
  }
  return { mode, processes: pids.size, childRuns: 1, exports: 1, recovered: mode !== "normal" };
}
