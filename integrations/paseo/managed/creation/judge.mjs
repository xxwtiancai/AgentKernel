import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function grade(row, phase) {
  assert.equal(row.phase, phase);
  assert.deepEqual(row.calls, phase === "stock" ? null : phase === "agent"
    ? ["provision", "provider", "connected"] : ["provision"]);
  assert.deepEqual(row.first, {
    phase: phase === "stock" ? "completed" : phase === "agent" ? "workspace_ready" : "accepted",
    inFlight: phase === "stock" ? null : phase,
    claims: phase === "agent" ? 2 : 1,
    instances: 1,
  });
  assert.equal(row.replay, phase === "stock" ? "completed" : "failed");
  assert.equal(row.outcomeUnknown, phase !== "stock");
  assert.equal(row.sameInstance, true);
  assert.equal(row.sameRevision, true);
  assert.equal(row.conflict, "workspace_request_key_conflict");
  assert.equal(row.claimConflict, "workspace_id_conflict");
  assert.equal(row.killed, phase !== "stock");
  assert.equal(row.progress[0], "accepted");
  assert.equal(row.progress.includes("workspace_ready"), phase !== "workspace");
  assert.ok(row.elapsedNs > 0 && row.maxRSSKiB > 0);
}

const [phase, ...files] = process.argv.slice(2);
if (!phase) {
  const sample = {
    phase: "agent", calls: ["provision", "provider", "connected"], progress: ["accepted", "workspace_ready"],
    first: { phase: "workspace_ready", inFlight: "agent", claims: 2, instances: 1 },
    replay: "failed", outcomeUnknown: true, sameInstance: true, sameRevision: true, killed: true,
    conflict: "workspace_request_key_conflict", claimConflict: "workspace_id_conflict", elapsedNs: 1, maxRSSKiB: 1,
  };
  grade(sample, "agent");
  const faults = [
    { calls: [...sample.calls, "provider"] }, { calls: ["provision"] },
    { progress: ["accepted"] }, { first: { ...sample.first, instances: 2 } },
    { first: { ...sample.first, claims: 1 } }, { outcomeUnknown: false }, { sameRevision: false },
    { sameInstance: false }, { replay: "completed" }, { conflict: null }, { claimConflict: null },
    { killed: false },
  ];
  for (const bad of faults) assert.throws(() => grade({ ...sample, ...bad }, "agent"), assert.AssertionError);
  console.log(JSON.stringify({ rejected: faults.length, valid: true }));
} else {
  const facts = files.map(file => {
    const row = JSON.parse(readFileSync(file, "utf8"));
    grade(row, phase);
    const { elapsedNs, maxRSSKiB, ...comparison } = row;
    return comparison;
  });
  assert.ok(files.length === 1 || files.length === 2);
  if (files.length === 2) assert.deepEqual(facts[0], facts[1]);
  console.log(JSON.stringify({ phase, checked: files.length, outcome: facts[0].replay }));
}
