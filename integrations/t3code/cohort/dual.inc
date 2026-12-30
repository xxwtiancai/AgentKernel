const requests = yield* ProviderContinuationRequests;
    const mode = process.env.AK_TRACE.split("/").at(-1).slice("t3-dual-".length, -5);
    const db = new NodeSqlite.DatabaseSync(process.env.HOME + "/cohort.db");
    install(db);
    yield* Effect.addFinalizer(() => Effect.sync(() => db.close()));
    const decisions = [];
    for (const role of ["delivery", "dispatch"]) {
      attachController(requests, db, parentThreadId, role);
      if (mode === "native") continue;
      const policy = mode === "shadow" ? "shadow" : mode === "both" || mode === "withdraw" || mode === role ? "kernel" : "native";
      switchCohort(requests, parentThreadId, 0, policy, row => decisions.push(row), role);
    }
    yield* eventSink.write({ events: [question] });
    const snapshot = sql`SELECT total_changes() AS changes,
      (SELECT count(*) FROM orchestration_v2_projection_messages) AS messages,
      (SELECT count(*) FROM orchestration_v2_projection_runs) AS runs,
      (SELECT count(*) FROM orchestration_v2_effect_outbox) AS outbox,
      (SELECT coalesce(sum(attempt_count),0) FROM orchestration_v2_effect_outbox) AS attempts`;
    const snapshotWithPosition = Effect.gen(function* () {
      const state = (yield* snapshot)[0];
      const sequence = yield* eventSink.latestSequence();
      const parent = yield* eventSink.latestSequence({ threadId: parentThreadId });
      return { ...state, sequence, parent };
    });
    const trace = { mode, decisions, entry: [], allocations: {}, derived: {},
      byRole: { delivery: {}, dispatch: {} }, before: yield* snapshotWithPosition };
    const command = {
      type: "delegated_task.request", parentThreadId, parentRunId: parentRun.id,
      parentNodeId: parentRun.rootNodeId, task: "Independent dispatch", completionWake: "always",
      modelSelection, runtimeMode: "full-access", interactionMode: "default",
      createdBy: "agent", creationSource: "mcp",
    };
    globalThis.__akDual = {
      trace, command, role: "delivery", withdraw() {
        if (mode === "withdraw") {
          assert.equal(switchCohort(requests, parentThreadId, 1, "native", undefined, "dispatch"), 2);
        }
      },
    };
    yield* reactor.handle(question);
    delete globalThis.__akDual;
    const projection = yield* projections.getThreadRecords(parentThreadId, ["subagents", "messages", "runs"]);
    const wakes = projection.messages.filter(m => m.id === "message:delegated-task-question:" +
      parentThreadId + ":" + question.payload.id);
    const added = projection.subagents.filter(t => t.id !== task.id);
    const remaining = yield* projections.getRuntimeRequest(task.childThreadId, question.payload.id);
    assert.equal(remaining.status, "pending");
    trace.pending = remaining.id === question.payload.id;
    trace.after = yield* snapshotWithPosition;
    trace.questions = wakes.length;
    trace.children = added.length;
    if (mode === "withdraw") {
      assert.equal(wakes.length, 0);
      assert.equal(added.length, 0);
    } else {
      assert.equal(wakes.length, 1);
      assert.equal(added.length, 1);
      const [delivery] = wakes;
      const [sibling] = added;
      const waiting = projection.runs.find(r => r.id === delivery.runId);
      const launched = yield* projections.getThreadRecords(sibling.childThreadId, ["runs", "messages"]);
      assert.equal(waiting.userMessageId, delivery.id);
      assert.equal(waiting.status, "queued");
      assert.notEqual(sibling.childThreadId, task.childThreadId);
      assert.equal(sibling.runId, parentRun.id);
      assert.equal(sibling.status, "running");
      assert.equal(launched.runs.length, 1);
      assert.equal(launched.messages.length, 1);
      assert.equal(launched.runs[0].userMessageId, launched.messages[0].id);
      assert.equal(launched.messages[0].text, command.task);
      trace.bound = true;
      trace.queued = waiting.status;
      trace.childStatus = launched.runs[0].status;
      trace.childSequence = yield* eventSink.latestSequence({ threadId: sibling.childThreadId });
    }
    saveObservation(process.env.AK_TRACE, JSON.stringify(trace) + "\n", { flag: "wx" });
  }).pipe(Effect.provide(DelegatedTaskQuestionReactor.layer.pipe(Layer.provideMerge(layerTest))));
});
