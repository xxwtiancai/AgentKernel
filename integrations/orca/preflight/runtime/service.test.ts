import assert from "node:assert/strict";
import crypto from "node:crypto";
import { copyFileSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { it, vi } from "vitest";
import { OrcaRuntimeService } from "./orca-runtime";
import { OrchestrationDb } from "./orchestration/db/orchestration-db";
import { eraseRpcMethods, isStreamingMethod } from "./rpc/core";
import { RpcDispatcher } from "./rpc/dispatcher";
import { ORCHESTRATION_METHODS } from "./rpc/methods/orchestration/orchestration";
import { runsOrchestrationAccessCheck } from "./rpc/methods/orchestration/access/orchestration-method-access";
import { ORCHESTRATION_CONTRACT_VERSION } from "../../shared/orchestration/orchestration-runtime-capabilities";
import { formatOrcaSessionAddress, parseOrcaSessionAddress } from "../../shared/agent-session/identity/orca-session-address";

it("OR01 and OR04 preserve the coordinator's native dispatch and terminal boundary", async () => {
  const mode = process.env.AK_MODE;
  assert.ok(mode === "native" || mode === "shadow");
  const shadow = mode === "shadow"
    ? createRequire(process.env.AK_CONSUMER + "/package.json")("agentkernel-scheduler/v2").decidePart
    : null;
  const sessionId = parseOrcaSessionAddress("orca_session_id:11111111-1111-4111-8111-111111111111");
  assert.ok(sessionId);
  const address = formatOrcaSessionAddress(sessionId);
  const caller = { address, terminalHandle: null, paneKey: null, orcaSessionId: sessionId, sessionId,
    workspaceId: "repo_1::wt" };
  const seed = process.env.AK_DATA + "/seed.db";
  if (mode === "native") {
    const original = new OrchestrationDb(seed);
    try {
      const run = original.runs.createRun({ objective: "Review", coordinatorHandle: null,
        coordinatorPaneKey: null, coordinatorOrcaSessionId: sessionId });
      original.tasks.createTask({ id: "code", runId: run.id, spec: "code" });
      original.messages.insertMessage({ runId: run.id, type: "status", from: "term_code",
        to: "term_review", subject: "90%" });
    } finally {
      original.close();
    }
  }
  const file = process.env.AK_DATA + "/" + mode + ".db";
  copyFileSync(seed, file);
  const db = new OrchestrationDb(file);
  const proof = new DatabaseSync(file, { readOnly: true });
  const runtime = new OrcaRuntimeService(null);
  runtime.parts.crew.setOrchestrationDb(db);
  const dispatcher = new RpcDispatcher({ runtime, methods: ORCHESTRATION_METHODS });
  const methods = eraseRpcMethods(ORCHESTRATION_METHODS);
  const identity = proof.prepare("SELECT run_id FROM tasks WHERE id='code'").get();
  assert.ok(identity && typeof identity.run_id === "string");
  const run = identity.run_id;
  async function invoke(name: string, params: object) {
    const handler = methods.find(m => m.name === "orchestration." + name);
    assert.ok(handler && !isStreamingMethod(handler) && handler.params);
    assert.ok(runsOrchestrationAccessCheck(handler));
    return handler.handler(handler.params.parse({ run, ...params }), { runtime, orchestrationCaller: caller });
  }

  const terminal = vi.spyOn(runtime.parts.input, "sendTerminalAgentPrompt");
  const random = vi.spyOn(crypto, "randomBytes");
  syncBuiltinESMExports();
  let crew = 0;
  const detach = db.crewChanges.subscribe(() => { crew++; });
  const metadata = db.db.prepare("SELECT total_changes() AS changes, last_insert_rowid() AS lastId");
  function counters() {
    return { ...metadata.get(), allocations: random.mock.calls.filter(([size]) => size === 6).length,
      terminalCalls: terminal.mock.calls.length, crew };
  }

  const rows = [];
  let task: string;
  try {
    for (const op of ["create", "preview", "early", "complete", "dispatch", "repeat", "list"]) {
      const start = process.hrtime.bigint();
      let error = null;
      let preview = false;
      let listed = false;
      if (op === "create") {
        const result = await invoke("taskCreate", { callerTerminalHandle: address, spec: "review",
          deps: JSON.stringify(["code"]) });
        task = result.task.id;
        assert.match(task, /^task_[a-f0-9]{12}$/);
      } else if (op === "complete") {
        const result = await invoke("taskUpdate", {
          callerTerminalHandle: address, id: "code", status: "completed",
        });
        assert.equal(result.task.status, "completed");
      } else if (op === "list") {
        const response = await dispatcher.dispatch({
          id: "list", authToken: "local", method: "orchestration.taskList",
          orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION, params: { run },
        });
        assert.ok(response.ok, JSON.stringify(response));
        assert.equal(response.result.count, 2);
        const row = response.result.tasks.find(t => t.id === task);
        assert.equal(row.status, "dispatched");
        assert.equal(row.assignee_handle, "term_review");
        listed = true;
      } else {
        try {
          const result = await invoke("dispatch", { task, from: address, to: "term_review",
            inject: false, dryRun: op === "preview" });
          assert.equal(result.injected, false);
          if (op === "preview") {
            assert.equal(result.dispatch, null);
            assert.ok(result.dryRun && result.preamble.includes("ctx_dryrun"));
            preview = true;
          } else {
            assert.equal(result.dispatch.task_id, task);
            assert.equal(result.dispatch.creator_orca_session_id, sessionId);
          }
        } catch (cause) {
          if (op !== "early" && op !== "repeat") throw cause;
          assert.equal(cause.code, "task_not_startable");
          error = cause.code;
        }
      }
      const elapsedNs = Number(process.hrtime.bigint() - start);
      const dep = proof.prepare("SELECT status FROM tasks WHERE id='code'").get().status;
      const review = proof.prepare("SELECT status, deps FROM tasks WHERE id=?").get(task);
      assert.deepEqual(JSON.parse(review.deps), ["code"]);
      const dispatch = proof.prepare("SELECT status, assignee_handle FROM dispatch_contexts WHERE task_id=?")
        .all(task).map(d => [d.status, d.assignee_handle]);
      const mail = proof.prepare("SELECT type, read, delivered_at FROM messages ORDER BY sequence")
        .all().map(m => [m.type, m.read, m.delivered_at]);
      const before = counters();
      const advice = shadow && !dispatch.length ? shadow({
        kind: "readiness", task, gates: [], holds: [],
        dependencies: [{ id: "code", status: dep === "completed" ? "succeeded" : dep }],
      }).kind : null;
      assert.deepEqual(counters(), before);
      rows.push({ op, error, preview, listed, task: review.status, dep, dispatch, mail,
        ...before, advice, elapsedNs });
    }
    writeFileSync(process.env.AK_OUT + "/" + mode + ".json", JSON.stringify(rows, null, 2) + "\n", { flag: "wx" });
  } finally {
    detach();
    random.mockRestore();
    syncBuiltinESMExports();
    terminal.mockRestore();
    proof.close();
    db.close();
  }
});
