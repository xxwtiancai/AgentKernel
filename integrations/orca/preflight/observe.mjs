import assert from "node:assert/strict";
import crypto from "node:crypto";
import { copyFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import { DatabaseSync } from "node:sqlite";

const mode = process.argv[2];
assert.ok(["native", "shadow"].includes(mode));
let ids = 0;
let externalCalls = 0;
const randomBytes = crypto.randomBytes;
crypto.randomBytes = function (size, ...rest) {
  if (size === 6) ids++;
  return randomBytes(size, ...rest);
};
function refuseNetwork() {
  externalCalls++;
  throw new Error("Unexpected network request in the native database path");
}
Socket.prototype.connect = refuseNetwork;
globalThis.fetch = refuseNetwork;

const { OrchestrationDb } = createRequire(import.meta.url)("./orca.cjs");
const shadow = mode === "shadow" ? (await import("agentkernel-scheduler/v2")).decidePart : null;
const seed = "data/seed.db";

if (mode === "native") {
  const host = new OrchestrationDb(seed);
  try {
    const { id: runId } = host.runs.createRun({
      objective: "OR01 and OR02", coordinatorHandle: "term_lead", coordinatorPaneKey: null,
    });
    for (const id of ["code", "tests"]) host.tasks.createTask({ id, spec: id, runId });
    const task = host.tasks.createTask({ id: "review", spec: "review", runId, deps: ["code", "tests"] });
    assert.equal(task.status, "pending");
    host.decisionGates.createGate({ taskId: task.id, question: "Proceed?" });
    assert.throws(() => host.tasks.createTask({ spec: "cross-scope", runId: "run_legacy_local", deps: [task.id] }),
      /must belong to run/);
    assert.equal(host.db.pragma("user_version", { simple: true }), 58);
  } finally {
    host.close();
  }
}

function trace(answerFirst) {
  const file = "data/" + mode + (answerFirst ? "-answer" : "-code") + ".db";
  copyFileSync(seed, file);
  const host = new OrchestrationDb(file);
  const proof = new DatabaseSync(file, { readOnly: true });
  const rows = [];
  const crew = [];
  const offset = ids;
  const detach = host.crewChanges.subscribe(change => crew.push([...change].sort()));
  const { id: gate, run_id: runId } = proof.prepare("SELECT id, run_id FROM decision_gates").get();
  const tasks = proof.prepare("SELECT id, status, deps FROM tasks ORDER BY id");
  const gates = proof.prepare("SELECT status, resolution FROM decision_gates WHERE id = ?");
  const messages = proof.prepare("SELECT type, read, delivered_at FROM messages ORDER BY sequence");
  const dispatches = proof.prepare("SELECT task_id, status FROM dispatch_contexts ORDER BY rowid");
  const metadata = host.db.prepare("SELECT total_changes() AS changes, last_insert_rowid() AS lastId");
  const dispatch = () => host.dispatches.createDispatchContext({ taskId: "review", maxDepth: 1,
    creator: { kind: "terminal", handle: "term_lead" }, assigneeHandle: "term_reviewer" });

  function record(event, operation, failure) {
    const start = process.hrtime.bigint();
    let error = null;
    try {
      operation();
    } catch (cause) {
      if (!failure || cause.code !== failure) throw cause;
      error = cause.code;
    }
    const elapsedNs = Number(process.hrtime.bigint() - start);
    const all = new Map(tasks.all().map(task => [task.id, task]));
    const current = gates.get(gate);
    const review = all.get("review");
    const projection = {
      kind: "readiness", task: review.id, holds: [],
      dependencies: JSON.parse(review.deps).map(id => {
        const { status } = all.get(id);
        return { id, status: status === "completed" ? "succeeded" : status };
      }),
      gates: [{ id: gate, task: review.id, to: "term_lead",
        ...(current.status === "resolved" && { answer: current.resolution }) }],
    };
    const before = { ...metadata.get(), ids, externalCalls, notifications: crew.length };
    const check = process.hrtime.bigint();
    const advice = shadow && event !== "claim" ? shadow(structuredClone(projection)).kind : null;
    const observerNs = Number(process.hrtime.bigint() - check);
    assert.deepEqual({ ...metadata.get(), ids, externalCalls, notifications: crew.length }, before);
    rows.push({ event, elapsedNs, observerNs, error, advice, state: {
      review: review.status, code: all.get("code").status, tests: all.get("tests").status,
      gate: current.status, resolution: current.resolution, mail: messages.all(), dispatches: dispatches.all(),
      ids: ids - offset, ...metadata.get(), crew: [...crew], externalCalls,
    } });
  }

  try {
    record("open", () => {});
    record("progress", () => host.messages.insertMessage({
      runId, type: "status", from: "term_code", to: "term_review", subject: "90%",
    }));
    record("refused", dispatch, "task_not_startable");
    record("tests", () => host.taskStatus.updateTaskStatus("tests", "completed"));
    const answer = () => host.decisionGates.resolveGate(gate, "yes");
    const code = () => host.taskStatus.updateTaskStatus("code", "completed");
    if (answerFirst) {
      record("answer", answer);
      record("code", code);
    } else {
      record("code", code);
      record("answer", answer);
    }
    record("replay", answer);
    record("replay", answer);
    record("conflict", () => host.decisionGates.resolveGate(gate, "no"), "answer_conflict");
    record("claim", dispatch);
    return rows;
  } finally {
    detach();
    proof.close();
    host.close();
  }
}

const traces = [trace(true), trace(false)];
writeFileSync(process.env.OUT + "/" + mode + ".json", JSON.stringify(traces, null, 2) + "\n");
console.log({ mode, node: process.version, sqlite: process.versions.sqlite, maxRSSKiB: process.resourceUsage().maxRSS });
