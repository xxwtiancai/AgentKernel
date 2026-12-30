import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export const workload = JSON.parse(readFileSync(new URL("./workload.json", import.meta.url), "utf8"));
const note = { id: "currency", from: "billing", to: "review", body: "计价单位为分" };
const request = { id: "order", from: "billing", to: "review", body: "7 x 125" };
const receipt = { id: "reply-order", from: "review", to: "billing", body: "875", replyTo: "order" };

export function expected(interrupted) {
  const damaged = Object.fromEntries(["00-broken.json", "03-foreign.json", "04-future.json"]
    .map(name => [name, workload[name]]));
  const empty = { pending: {}, quarantine: {}, inbox: [], reads: [], appended: [] };
  const blocked = { ...empty, quarantine: damaged, pending: {
    "01-note.json": workload["01-note.json"], "02-request.json": workload["02-request.json"],
  } };
  const arrived = { ...empty, quarantine: damaged, inbox: [note, request], appended: [note, request] };
  const retried = { ...arrived, quarantine: { ...damaged, "05-conflict.json": workload["05-conflict.json"] } };
  const answered = { ...retried, reads: [note, request], pending: {
    "reply.json": JSON.stringify({ version: 1, ...receipt }) + "\n",
  } };
  const replied = { ...answered, pending: {}, inbox: [note, request, receipt],
    appended: [note, request, receipt] };
  return {
    offline: blocked,
    ...(interrupted && { interrupted: { ...arrived, pending: { "02-request.json": workload["02-request.json"] } } }),
    online: arrived,
    replay: retried,
    answered,
    replied,
    read: { ...replied, reads: [note, request, receipt] },
  };
}

export function inspect(stages, interrupted) {
  const wanted = expected(interrupted);
  assert.deepEqual(Object.keys(stages), Object.keys(wanted));
  const pids = new Set();
  for (const [stage, snapshot] of Object.entries(wanted)) {
    const { pid, status, signal, observed } = stages[stage];
    assert.ok(Number.isSafeInteger(pid) && pid > 1 && !pids.has(pid), stage);
    pids.add(pid);
    assert.deepEqual([status, signal], stage === "interrupted" ? [null, "SIGKILL"] : [0, null], stage);
    assert.deepEqual(observed, snapshot, stage);
  }
  return { interruptions: Number(interrupted), appends: stages.read.observed.appended.length,
    reads: stages.read.observed.reads.length, quarantine: Object.keys(stages.read.observed.quarantine).length };
}
