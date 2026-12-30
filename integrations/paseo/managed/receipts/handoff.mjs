import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { nativeId } from "./bridge.mjs";

export async function handoff({ name, open, facts, mode, prior, dir }) {
  const managed = mode === "managed";
  const kernel = managed && await import("agentkernel-scheduler/v2");
  const reports = managed && await import("./reports.mjs");
  const tickets = prior ?? ["red", "blue"].map(task => ({
    task, messageId: task, body: "review " + task, owner: "editor", epoch: 0,
  }));
  const targets = Object.fromEntries(["worker", "editor", "lead"].map(id =>
    [id, { ...facts().targets.worker, instance: id + "-1" }]));
  const auth = (actor = "@host") => ({
    ...facts(actor), targets, capacity: 2, instance: targets[actor]?.instance ?? actor,
  });
  let callbacks;
  const f = await open(name, auth, request => {
    if (!managed || request.recipientId !== "worker") return;
    const ticket = tickets.find(t => t.messageId === request.messageIds[0]);
    const binding = callbacks.reserve(ticket.action, {
      source: "queue", operation: ticket.task, account: request.caller.account.id,
      epoch: 1, body: request.prompt, artifact: Buffer.from(request.prompt),
    }, auth());
    assert.deepEqual(request.messageIds, [binding.messageId]);
    ticket.attempt = binding.attempt;
    ticket.grant = binding.grant;
  });
  const db = managed && new DatabaseSync(join(dir, name, "kernel.sqlite"));
  function caller(item) {
    return {
      callId: item.callId, instance: item.instance, agent: item.recipientId, account: item.accountId,
      epoch: 1, artifact: Buffer.from(item.text),
    };
  }
  async function send(id, text, target) {
    await f.enqueue(id, text, target);
    await f.flush(target);
    assert.deepEqual(f.errors, []);
  }
  try {
    if (managed) callbacks = reports.openReports(db, name);
    if (!prior) {
      if (managed) {
        for (const { task, body } of tickets) {
          f.dispatch(task, "editor", { kind: "submit", to: "worker", task, lane: task, input: body, after: [] });
        }
        const starts = f.dispatch("start", "@host", { kind: "tick" }).actions;
        assert.deepEqual(starts.map(a => a.intent.task), ["red", "blue"]);
        for (const [index, action] of starts.entries()) {
          tickets[index].action = action.id;
          tickets[index].messageId = f.bridge.submission(action.id).messageId;
        }
      }
      for (const ticket of tickets) {
        await send(ticket.messageId, ticket.body, "worker");
        const item = f.received().at(-1);
        assert.deepEqual(item.messageIds, [ticket.messageId]);
        if (managed) callbacks.accept({ ...caller(item), messageId: ticket.messageId }, auth());
      }
      assert.equal(f.received().length, 2);
      const move = { kind: "handoff", task: "red", epoch: 0, to: "lead" };
      const stop = { kind: "stop", task: "red", epoch: 1 };
      if (managed) {
        assert.equal(f.dispatch("move", "editor", move).outcome, "applied");
        if (name === "stopped") {
          const [cancel] = f.dispatch("stop", "lead", stop).actions;
          assert.equal(f.work.claim(cancel.id, auth()).intent.kind, "cancel");
        }
      } else if (mode === "native-pending") {
        const first = tickets.find(t => t.task === move.task && t.owner === "editor" && t.epoch === move.epoch);
        first.owner = move.to;
        first.epoch++;
        if (name === "stopped" && first.owner === "lead" && first.epoch === stop.epoch) first.stopped = true;
      }
      return tickets;
    }

    const state = {};
    if (managed) {
      f.work.recover(auth());
      state.oldControl = f.dispatch("old", "editor", { kind: "stop", task: "red", epoch: 0 }).outcome;
      state.reports = [];
    }
    for (const ticket of tickets) await send(ticket.messageId, ticket.body, "worker");
    const starts = f.received();
    assert.equal(starts.length, 2);
    assert.notEqual(starts[0].callId, starts[1].callId);
    for (const item of starts.reverse()) {
      const [messageId] = item.messageIds;
      const ticket = tickets.find(t => t.messageId === messageId);
      assert.equal(ticket.body, item.text);
      if (mode === "native") continue;
      if (!managed) {
        if (ticket.stopped) continue;
        for (let i = 0; i < 2; i++) await send("reply-" + item.callId, item.digest, ticket.owner);
        continue;
      }
      const { attempt, grant } = ticket;
      const payload = { attempt, grant, outcome: "succeeded", result: item.digest };
      const worker = auth(item.recipientId);
      const snapshot = f.work.read();
      const preview = kernel.decide(snapshot, {
        schema: 2, scope: name, actor: worker.principal,
        id: kernel.canonical(["report", messageId, item.callId]), fact: { kind: "report", ...payload },
      }, worker);
      assert.deepEqual(f.work.read(), snapshot);
      const settle = () => callbacks.report(caller(item), payload, worker);
      const decision = settle();
      assert.deepEqual(decision, preview);
      state.reports.push(decision.outcome);
      assert.equal(settle().outcome, decision.outcome === "applied" ? "duplicate" : "stale");
      if (decision.outcome === "stale") continue;
      const [action] = decision.actions;
      const { target, message, kind } = f.work.claim(action.id, auth()).intent;
      assert.equal(kind, "deliver");
      const mail = decision.next.graph.mail.find(m => m.id === message);
      const key = "reply-" + nativeId(action.id);
      await send(key, mail.body, target);
      assert.deepEqual(f.received().at(-1).messageIds, [key]);
      f.dispatch("receipt-" + ticket.task, "@host", { kind: "receipt", action: action.id, evidence: "accepted" });
      f.dispatch("release-" + ticket.task, "@host", { kind: "release", grant });
      await send(key, mail.body, target);
    }
    if (managed) {
      assert.deepEqual(f.dispatch("finish", "@host", { kind: "tick" }).actions, []);
      const { graph } = f.work.read();
      state.tasks = graph.tasks.map(t => [t.owner, t.status, t.result ?? false]);
      state.late = f.work.history(auth()).map(row => row.event.fact.result);
      state.grants = graph.attempts.filter(a => a.grant).map(a => a.task);
      state.pending = graph.pending.map(a => a.intent.kind);
    }
    return {
      ...state,
      effects: f.received().map(item => [item.recipientId, item.accountId, item.text]),
      queued: (await f.store.listAll()).length,
      completed: f.database.read(sql => sql.all("SELECT agent_id FROM message_receipts WHERE state='completed' ORDER BY agent_id")
        .map(row => row.agent_id)),
    };
  } finally {
    if (db) db.close();
    await f.close();
  }
}
