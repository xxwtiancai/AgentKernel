const requests = yield* ProviderContinuationRequests;
    const mode = process.env.AK_TRACE.split("/").at(-1).slice("t3-cohort-".length, -5);
    const observed = [];
    const trace = { mode, observed, planner: [], effects: [], staged: [], allocations: 0, offers: 0, receives: 0 };
    const snapshot = sql`SELECT total_changes() AS changes,
      (SELECT count(*) FROM orchestration_v2_projection_messages) AS messages,
      (SELECT count(*) FROM orchestration_v2_projection_runs) AS runs,
      (SELECT count(*) FROM orchestration_v2_effect_outbox) AS outbox,
      (SELECT coalesce(sum(attempt_count),0) FROM orchestration_v2_effect_outbox) AS attempts`;
    const observe = ({ mode, facts, choice, agrees }) => {
      observed.push({
        mode, kind: choice.kind, agrees, pending: facts.pending.length,
        applied: facts.applied.length, frozen: Object.isFrozen(facts) &&
          Object.isFrozen(facts.task) && Object.isFrozen(facts.parent) &&
          Object.isFrozen(facts.pending) && Object.isFrozen(facts.applied) &&
          (!facts.parent.batch || Object.isFrozen(facts.parent.batch) && Object.isFrozen(facts.parent.batch.tasks)),
      });
    };
    const tasks = [];
    for (const key of ["first", "second", "queued", "quiet", "started"]) {
      const result = yield* orchestrator.dispatch({
        type: "delegated_task.remote.request",
        commandId: CommandId.make("register-" + key),
        parentThreadId, parentRunId: parentRun.id, parentNodeId: parentRun.rootNodeId,
        task: "Check " + key, driver: ProviderDriverKind.make("remote"), modelSelection,
        remoteChild: { environmentId: EnvironmentId.make("environment:box"),
          threadId: ThreadId.make("thread:worker-" + key), label: "Worker " + key },
        completionWake: key === "quiet" ? "settled_only" : "always",
      });
      const stored = result.storedEvents.find(row => row.event.type === "subagent.updated");
      tasks.push(stored.event.payload.id);
    }
    assert.equal(new Set(tasks).size, 5);
    const finish = index => orchestrator.dispatch({
      type: "delegated_task.remote.complete", commandId: CommandId.make("finish-" + index),
      parentThreadId, taskId: tasks[index], status: "completed", result: "Done " + index, stoppedThere: "ran-out",
    });
    const read = projections.getThreadRecords(parentThreadId, ["runs", "messages", "subagents"]);
    const settle = Effect.gen(function* () {
      for (let i = 0; i < 4; i++) {
        const waiting = requests.settled(parentThreadId);
        if (!waiting) return;
        yield* waiting;
      }
      assert.fail("Continuation queue did not settle");
    });
    const report = () => saveObservation(process.env.AK_TRACE, JSON.stringify(trace) + "\n", { flag: "wx" });
    const owner = projection => projection.runs.find(run => run.id === parentRun.id);
    const deliveries = projection => projection.messages.filter(m => m.delegatedCompletion?.parentRunId === parentRun.id);
    const state = (projection, index) => projection.subagents.find(task => task.id === tasks[index]);
    trace.before = (yield* snapshot)[0];
    if (mode !== "native") {
      const version = switchCohort(requests, parentThreadId, 0, mode === "shadow" ? "shadow" : "kernel", observe);
      if (mode === "disabled") switchCohort(requests, parentThreadId, version, "native");
    }
    globalThis.__akCohort = trace;
    trace.sibling = tasks[1];
    if (mode === "incomplete") {
      const outcome = yield* Effect.exit(finish(0));
      assert.equal(outcome._tag, "Failure");
      const current = yield* read;
      trace.refused = !owner(current).delegatedCompletion?.delivery && deliveries(current).length === 0 &&
        tasks.every((id, i) => state(current, i).result === null) && trace.offers === 0;
      assert.ok(trace.refused);
      trace.after = (yield* snapshot)[0];
      delete globalThis.__akCohort;
      report();
      return;
    }
    yield* finish(0);
    yield* settle;
    const first = yield* read;
    const reservation = owner(first).delegatedCompletion.delivery;
    assert.deepEqual(reservation.taskIds, tasks.slice(0, 2));
    assert.equal(reservation.generation, 1);
    const [wake] = deliveries(first);
    assert.equal(wake.id, reservation.messageId);
    assert.deepEqual(wake.delegatedCompletion.taskIds, tasks.slice(0, 2));
    const wakeRun = first.runs.find(r => r.id === wake.runId);
    assert.equal(wakeRun.status, "queued");
    trace.first = reservation.taskIds.map(id => tasks.indexOf(id));
    yield* finish(2);
    yield* settle;
    const queued = yield* read;
    const [extended] = deliveries(queued);
    assert.equal(extended.id, wake.id);
    assert.deepEqual(extended.delegatedCompletion.taskIds, tasks.slice(0, 3));
    assert.equal(extended.delegatedCompletion.generation, 1);
    yield* finish(3);
    yield* settle;
    const now = yield* DateTime.now;
    yield* projections.apply({
      type: "run.updated", id: EventId.make("event:completion-entered-run"), occurredAt: now,
      threadId: parentThreadId, runId: wakeRun.id,
      payload: { ...wakeRun, status: "starting", startedAt: now },
    });
    yield* finish(4);
    yield* settle;
    const final = yield* read;
    const batch = owner(final).delegatedCompletion.delivery;
    assert.deepEqual(batch.taskIds, tasks.slice(0, 3));
    assert.equal(batch.messageId, reservation.messageId);
    assert.equal(batch.generation, reservation.generation);
    assert.equal(deliveries(final).length, 1);
    assert.deepEqual(deliveries(final)[0].delegatedCompletion, extended.delegatedCompletion);
    trace.final = batch.taskIds.map(id => tasks.indexOf(id));
    trace.states = tasks.map((_, i) => state(final, i).completionDelivery?.state ?? "unobserved");
    trace.finished = tasks.map((_, i) => state(final, i).status);
    trace.after = (yield* snapshot)[0];
    delete globalThis.__akCohort;
    report();
  }).pipe(Effect.provide(layerTest)),
);
