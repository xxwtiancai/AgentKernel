const requests = yield* ProviderContinuationRequests;
    const mode = process.env.AK_TRACE.split("/").at(-1).slice("t3-cohort-".length, -5).replace(/^paused-[123]$/, "paused");
    const observed = [];
    const file = process.env.HOME + "/cohort.db";
    const db = new NodeSqlite.DatabaseSync(file);
    db.exec("PRAGMA busy_timeout=2000");
    install(db);
    attachController(requests, db, parentThreadId);
    yield* Effect.addFinalizer(() => Effect.sync(() => db.close()));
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
    if (["race", "paused", "drain"].includes(mode)) {
      const claim = currentClaim(requests, parentThreadId, "delivery");
      assert.equal(claim.generation, 1);
      const ticket = process.env.HOME + "/writer.json";
      trace.cut = point => {
        if (trace.hit || point !== mode) return;
        assert.equal(trace.allocations, 1);
        trace.hit = point;
        if (point === "paused") {
          saveObservation(ticket, JSON.stringify(claim), { flag: "wx", flush: true, mode: 0o600 });
          const control = fileURLToPath(new URL("./ak-consumer/revoke.mjs", import.meta.url));
          assert.ok(existsSync(control));
          const monitor = spawn(process.execPath, [control, file, String(process.pid), ticket], { stdio: "inherit" });
          assert.ok(monitor.pid && monitor.pid !== process.pid);
          process.kill(process.pid, "SIGSTOP");
          const receipt = JSON.parse(readFileSync(ticket + ".receipt", "utf8"));
          assert.equal(receipt.writer, process.pid);
          assert.equal(receipt.controller, monitor.pid);
          assert.equal(receipt.current.generation, 2);
          assert.equal(receipt.state, "T");
          trace.stop = { writer: receipt.writer, controller: receipt.controller, state: receipt.state,
            before: claim.generation, after: receipt.current.generation };
        } else {
          const version = switchCohort(requests, parentThreadId, claim.generation, "native");
          assert.equal(version, 2);
        }
      };
      if (mode !== "drain") {
        const outcome = yield* Effect.exit(finish(0));
        assert.equal(outcome._tag, "Failure");
        assert.equal(trace.hit, mode);
        const abandoned = yield* read;
        trace.rolledBack = !owner(abandoned).delegatedCompletion?.delivery && deliveries(abandoned).length === 0 &&
          tasks.every((_, i) => state(abandoned, i).result === null) && !trace.offers && !trace.receives;
        assert.ok(trace.rolledBack);
        if (mode === "paused") {
          const receipt = JSON.parse(readFileSync(ticket + ".receipt", "utf8"));
          attachController(requests, db, parentThreadId, "delivery", receipt.current);
        }
        trace.sibling = tasks[1];
      }
      yield* finish(0);
      yield* settle;
      assert.equal(trace.hit, mode);
      const current = yield* read;
      const currentMessage = owner(current).delegatedCompletion.delivery;
      assert.deepEqual(currentMessage.taskIds, tasks.slice(0, 2));
      assert.equal(deliveries(current)[0].id, currentMessage.messageId);
      const negative = yield* Effect.exit(eventSink.commitRejectedCommand({
        commandId: CommandId.make("finish-0"), threadId: parentThreadId,
        commandType: "delegated_task.remote.complete", rejectedAt: yield* DateTime.now,
        error: "Late old-owner rejection", claims: [claim],
      }));
      assert.equal(negative._tag, "Failure");
      yield* finish(0);
      yield* settle;
      const final = yield* read;
      assert.deepEqual(owner(final).delegatedCompletion.delivery, currentMessage);
      assert.equal(deliveries(final).length, 1);
      assert.equal(deliveries(final)[0].id, currentMessage.messageId);
      let staleCode;
      try {
        switchCohort(requests, parentThreadId, claim.generation, "kernel");
      } catch (error) {
        staleCode = (error as { code?: string }).code;
      }
      assert.equal(staleCode, "stale");
      trace.lateRejected = true;
      trace.active = currentClaim(requests, parentThreadId, "delivery").generation;
      trace.after = (yield* snapshot)[0];
      delete globalThis.__akCohort;
      report();
      return;
    }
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
    if (mode === "reports") {
      trace.reports = [];
      const position = eventSink.latestSequence({ threadId: parentThreadId });
      const replay = (index, result) => orchestrator.dispatch({
        type: "delegated_task.remote.complete", commandId: CommandId.make("finish-0"),
        parentThreadId, taskId: tasks[index], status: "completed", result, stoppedThere: "ran-out",
      });
      const check = (effect, expected, exit) => Effect.gen(function* () {
        const before = yield* position;
        const count = trace.reports.length;
        const outcome = yield* Effect.exit(effect);
        assert.equal(outcome._tag, exit);
        assert.equal(trace.reports.length, count + 1);
        assert.equal(trace.reports[count], expected);
        assert.equal(yield* position, before);
      });
      yield* check(finish(0), "duplicate", "Success");
      yield* check(replay(0, "Changed result"), "conflict", "Failure");
      yield* check(replay(1, "Done 0"), "stale", "Failure");
      const afterReplay = yield* read;
      assert.equal(state(afterReplay, 0).result, "Done 0");
      assert.deepEqual(owner(afterReplay).delegatedCompletion.delivery, reservation);
      yield* finish(2);
      yield* settle;
      const joined = yield* read;
      const membership = owner(joined).delegatedCompletion.delivery;
      assert.deepEqual(membership.taskIds, tasks.slice(0, 3));
      assert.equal(membership.messageId, reservation.messageId);
      yield* check(finish(0), "stale", "Failure");
      assert.deepEqual(owner(yield* read).delegatedCompletion.delivery, membership);
      yield* orchestrator.dispatch({
        type: "notification.delivery.accept", commandId: CommandId.make("accept-cohort"),
        threadId: parentThreadId, messageId: wake.id,
      });
      yield* settle;
      assert.equal(trace.reports.at(-1), "apply");
      const acknowledged = yield* read;
      assert.equal(owner(acknowledged).delegatedCompletion.delivery, null);
      trace.delivered = tasks.slice(0, 3).map((_, i) => state(acknowledged, i).completionDelivery.state);
      assert.deepEqual(trace.delivered, ["delivered", "delivered", "delivered"]);
      yield* check(finish(0), "unknown", "Failure");
      const prior = currentClaim(requests, parentThreadId, "delivery");
      transfer(db, prior, "native");
      yield* check(finish(0), "denied", "Failure");
      assert.equal(trace.deniedFirst, true);
      assert.equal(deliveries(yield* read).length, 1);
      trace.after = (yield* snapshot)[0];
      delete globalThis.__akCohort;
      report();
      return;
    }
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
