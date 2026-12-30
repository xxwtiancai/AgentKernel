import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { parentPort, workerData } from "node:worker_threads";
import { openStore } from "agentkernel-scheduler/sqlite";
import { decide } from "agentkernel-scheduler/v2";
import { openReports } from "../../managed/reports.mjs";
import { workerReportRefusal } from "./orca.mts";

function outcome(operation) {
  try {
    return operation().outcome;
  } catch (error) {
    assert.match(error.message, /^(Unbound Paseo invocation|Tool arguments changed after binding|Report does not match the host invocation)$/);
    return "rejected";
  }
}

export function writer(path) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000");
  const store = openStore(db, "review");
  const reports = openReports(db, "review");
  const changes = () => db.prepare("SELECT total_changes() n").get().n;

  function execute({ label, event, caller, payload, facts }) {
    const before = store.read();
    const n = changes();
    db.exec("PRAGMA query_only=ON");
    try {
      const binding = before.instances.find(i => i.attempt === payload?.attempt);
      const attempt = before.graph.attempts.find(a => a.id === payload?.attempt);
      const admission = event ? "outside-scope" : workerReportRefusal({
        from: caller.agent, dispatchId: payload.attempt,
        workerState: attempt.stopRequested ? "stopping" : attempt.phase === "ended" ? "succeeded" : "ready",
        processCurrent: binding.instance === facts.instance && binding.instance === caller.instance,
      })?.code ?? null;
      const preview = outcome(() => event ? decide(before, event, facts) : reports.preview(caller, payload, facts));
      assert.equal(db.isTransaction, false);
      assert.deepEqual(store.read(), before);
      const previewWrites = changes() - n;
      db.exec("PRAGMA query_only=OFF");
      const applied = outcome(() => event ? store.apply(event, facts) : reports.report(caller, payload, facts));
      return { label, admission, preview, previewWrites, outcome: applied, writes: changes() - n - previewWrites };
    } finally {
      db.exec("PRAGMA query_only=OFF");
    }
  }
  return { store, reports, execute, close() { store.close(); db.close(); } };
}

if (parentPort) {
  const connection = writer(workerData.path);
  try {
    const release = once(parentPort, "message");
    parentPort.postMessage(connection.store.read().graph.revision);
    await release;
    parentPort.postMessage(connection.execute(workerData.step));
  } finally {
    connection.close();
  }
}
