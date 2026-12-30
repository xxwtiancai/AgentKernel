import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { judge } from "./judge.mjs";
import { writer } from "./writer.mjs";

const scope = "review";
const agent = "reviewer";
const instance = "process-1";
const caps = { routes: [], lookup: false, dedup: false, cancel: true };
const facts = principal => ({
  principal, instance: principal === agent ? instance : principal,
  namespace: "paseo", mode: "L2", authorized: true, generation: 1, policy: "frozen", nowMs: 100,
  capacity: 2, targets: { [agent]: { instance, state: "idle", caps } },
});
const command = (actor, id, fact) => ({ label: id, event: { schema: 2, scope, id, actor, fact }, facts: facts(actor) });
const handoff = command("lead", "handoff", { kind: "handoff", task: "A", epoch: 0, to: "next" });
const stop = command("next", "stop", { kind: "stop", task: "A", epoch: 1 });

function seed({ store, reports }) {
  const inputs = ["Review left", "Review right"];
  for (const [index, task] of ["A", "B", "gate"].entries()) {
    const { event, facts } = command("lead", task, { kind: "submit", task, lane: task, to: agent,
      input: inputs[index] ?? "Publish", after: task === "gate" ? ["A", "B"] : [] });
    assert.equal(store.apply(event, facts).outcome, "applied");
  }
  const host = facts("@host");
  const tick = command("@host", "start", { kind: "tick" });
  const starts = store.apply(tick.event, host).actions;
  assert.deepEqual(starts.map(a => a.intent.task), ["A", "B"]);
  return starts.map(({ id, intent }, i) => {
    assert.equal(store.claim(id, host).state, "inflight");
    const artifact = Uint8Array.of(255, 0, i);
    const { messageId } = reports.reserve(id, {
      operation: intent.task, account: "lead", source: "editor", epoch: 1, body: inputs[i], artifact,
    }, host);
    const threadId = "same-thread";
    const turnId = "turn-" + i;
    const bound = reports.bindCodex({
      account: "lead", epoch: 1, agent, instance, artifact, threadId, turnId, requestId: i,
      submitted: [messageId], inputs: [{ threadId, turnId, item: {
        type: "userMessage", id: "raw-" + i, clientId: messageId, content: [{ type: "text", text: inputs[i] }],
      } }],
      tool: { threadId, turnId, callId: "tool-" + i, tool: "ak_report", arguments: { result: i ? "bravo" : "alpha" } },
    }, host);
    assert.equal(bound.outcome, "bound");
    return { label: i ? "second" : "first", caller: bound.caller, payload: bound.report, facts: facts(agent) };
  });
}

async function race(path, order, revision, collect) {
  const actors = order.map(step => new Worker(new URL("writer.mjs", import.meta.url), { workerData: { path, step } }));
  try {
    const ready = await Promise.all(actors.map(a => once(a, "message")));
    assert.deepEqual(ready, [[revision], [revision]]);
    for (const actor of actors) {
      const response = once(actor, "message");
      actor.postMessage("commit");
      collect((await response)[0]);
    }
  } finally {
    await Promise.all(actors.map(a => a.terminate()));
  }
}

async function run(path, name) {
  const connection = writer(path);
  const db = new DatabaseSync(path, { readOnly: true });
  const raw = () => JSON.parse(db.prepare("SELECT data FROM agentkernel_v2 WHERE scope=?").get(scope).data).domain;
  const rows = table => db.prepare("SELECT * FROM " + table + " ORDER BY rowid").all();
  const sources = () => [rows("paseo_operations"), rows("paseo_tool_calls")];
  const observations = [];
  try {
    const [a, b] = seed(connection);
    const initial = raw();
    const mapping = sources();
    assert.deepEqual(mapping.map(r => r.length), [2, 2]);
    assert.deepEqual(initial.graph.tasks.map(t => t.status), ["active", "active", "blocked"]);
    function collect(step) {
      const state = raw();
      assert.deepEqual(state, connection.store.read());
      assert.deepEqual(sources(), mapping);
      const { tasks, mail, attempts, revision } = state.graph;
      const transitions = revision - initial.graph.revision;
      assert.equal(transitions, state.receipts.length - initial.receipts.length);
      const history = rows("agentkernel_late").map(row => JSON.parse(row.entry).event.fact.attempt);
      assert.ok(history.every(id => id === a.payload.attempt));
      observations.push({ ...step, transitions, history: history.length,
        owner: tasks[0].owner, status: tasks.map(t => t.status), grants: attempts.filter(t => t.grant).length,
        results: mail.filter(m => m.kind === "result").map(m => m.task + ">" + m.to + ":" + m.body) });
    }
    const send = step => collect(connection.execute(step));
    send({ ...a, label: "replacement", facts: { ...a.facts, instance: "process-2" } });
    send({ ...a, label: "wrong-call", caller: { ...a.caller, callId: b.caller.callId } });
    send({ ...a, label: "wrong-artifact", caller: { ...a.caller, artifact: b.caller.artifact } });
    send({ ...a, label: "wrong-grant", payload: b.payload });
    send({ ...a, label: "wrong-epoch", caller: { ...a.caller, epoch: 2 } });
    send(b);
    send({ ...b, label: "second-again" });
    if (name === "stopped") {
      send(handoff);
      send(stop);
      send(a);
    } else {
      await race(path, name === "handoffFirst" ? [handoff, a] : [a, handoff], raw().graph.revision, collect);
    }
    send({ ...a, label: "first-again" });
    const state = raw();
    console.log(JSON.stringify({ name, observations,
      persisted: { domain: Object.keys(state), graph: Object.keys(state.graph),
        operation: Object.keys(mapping[0][0]), invocation: Object.keys(mapping[1][0]),
        rows: mapping.map(r => r.length), bytes: db.prepare("SELECT length(CAST(data AS BLOB)) AS n FROM agentkernel_v2").get().n },
      derived: { endpoints: state.endpoints.length, pending: state.graph.pending.length, instances: state.instances.length } }));
    return observations;
  } finally {
    db.close();
    connection.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "report-origin-"));
try {
  const rows = {};
  for (const name of ["handoffFirst", "reportFirst", "stopped"]) rows[name] = await run(join(dir, name), name);
  judge(rows);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
