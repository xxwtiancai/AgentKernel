import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import pino from "pino";
import { openDaemonDatabase } from "./src/server/database/index.ts";
import { createAgentMessageDelivery } from "./src/server/agent/agent-messages/delivery.ts";
import { agentMessageQueueSchema, createSqliteAgentMessageQueueStore }
  from "./src/server/agent/agent-messages/internal/sqlite-store.ts";
import { MessageReceipts, messageReceiptsSchema, fingerprintRequest }
  from "./src/server/message-receipts/index.ts";
import { MessageReceiptsTable } from "./src/server/message-receipts/receipts-table.ts";
import { RECEIPT_RETENTION_MS } from "./src/server/receipt-lifecycle.ts";
import { bindReceipts, nativeId } from "./bridge.mjs";
import { editQueuedMessage } from "./composer.mjs";
import { handoff } from "./handoff.mjs";

const [mode, phase, dir] = process.argv.slice(2);
assert.ok(["native", "native-pending", "managed"].includes(mode));
assert.ok(["save", "restart"].includes(phase));
const kernel = mode === "managed" ? await import("agentkernel-scheduler/sqlite") : null;
const start = process.hrtime.bigint();
const logger = pino({ level: "silent" });
const recipient = "worker";
const owner = "editor";
const caps = { routes: ["queue"], lookup: false, dedup: false, cancel: true };
const targets = { worker: { state: "idle", instance: "worker-1", caps } };
const facts = (principal = "@host") => ({
  mode: "L2", namespace: "g2a", principal, instance: principal, authorized: true,
  generation: 1, policy: "default", capacity: 1, targets, nowMs: Date.now(),
});
const run = promisify(execFile);
const read = path => readFileSync(path, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));

async function open(name, authority = facts, beforeWrite) {
  const root = join(dir, name);
  mkdirSync(root, { recursive: true });
  const log = join(root, "receiver.jsonl");
  const calls = join(root, "calls.jsonl");
  if (phase === "save") {
    writeFileSync(log, "");
    writeFileSync(calls, "");
  }
  const database = openDaemonDatabase({ path: join(root, "paseo.db"), logger,
    modules: [agentMessageQueueSchema, messageReceiptsSchema] });
  const receipts = new MessageReceipts({ database, logger, legacyDirectory: join(root, "legacy") });
  await receipts.initialize();
  const store = createSqliteAgentMessageQueueStore(database);
  const work = kernel?.openStore(join(root, "kernel.sqlite"), name);
  const bridge = work && bindReceipts(work, authority);
  const dispatch = (id, actor, fact) => work.apply({ schema: 2, id, scope: name, actor, fact }, authority(actor));
  const errors = [];
  const edits = [];
  const composer = { draft: "unsent draft", alreadySending: 0 };
  const edit = messageId => editQueuedMessage({
    messageId,
    model: {
      async withdraw(id) {
        const result = await delivery.withdraw(recipient, id);
        return { withdrawn: result.status === "withdrawn", item: result.item };
      },
    },
    alreadySending() { composer.alreadySending++; },
    restore({ text }) { composer.draft = text; },
  });
  const signals = new EventEmitter();
  const complete = ({ recipientId, id, fingerprint }) =>
    receipts.complete({ agentId: recipientId, messageId: id, fingerprint });
  const delivery = createAgentMessageDelivery({
    store, paseoHome: root,
    isolateMessage: (id, messageId) => id === recipient && /^ak2-[a-f0-9]{64}$/.test(messageId),
    onError(error) { errors.push(error.message); },
    onStop(listener) {
      signals.on("stop", listener);
      return () => signals.off("stop", listener);
    },
    resolveSenderAccount: ({ accountId }) => accountId === owner || (beforeWrite && accountId === recipient)
      ? { id: accountId, label: accountId, permissions: ["agent.write"] } : null,
    async dispatch(request) {
      const { recipientId, messageIds, caller, prompt } = request;
      assert.equal(caller.account.id, recipientId === recipient ? owner : recipient);
      appendFileSync(calls, JSON.stringify(messageIds) + "\n", { flush: true });
      if (name !== "reopen") edits.push((await delivery.withdraw(recipientId, messageIds[0])).status);
      const managed = bridge && messageIds.some(id => id.startsWith("ak2-"));
      const granted = managed ? bridge.admit(request) : request.admit();
      if (!granted) throw new Error("Dispatch fenced");
      if (managed && name === "admission") {
        const before = work.read();
        const cancel = await bridge.cancelQueued(delivery, prior.admission.ticket, facts(owner));
        assert.equal(cancel.status, "already_dispatching");
        assert.deepEqual(work.read(), before);
      }
      beforeWrite?.(request);
      const input = { recipientId, accountId: caller.account.id, messageIds, text: prompt,
        instance: authority().targets[recipientId].instance };
      const write = () => run(process.execPath, ["./receiver.mjs", log, JSON.stringify(input)],
        { timeout: 5_000 }).then(() => undefined);
      const started = mode === "native-pending" && name === "loss"
        ? receipts.send({
          agentId: recipientId, messageId: messageIds[0], request: { prompt },
          async send(beforeDispatch) {
            await beforeDispatch();
            await write();
            return "queued";
          },
        }) : write();
      if (name === "reopen") await edit(messageIds[0]);
      return { disposition: "turn_started", started };
    },
    onDelivered: item => bridge && item.id.startsWith("ak2-")
      ? bridge.delivered(item, complete) : complete(item),
  });
  await delivery.start();
  const flush = (target = recipient) => delivery.runInOrder(target, async () => {});
  async function enqueue(messageId, text, recipientId = recipient) {
    const request = { prompt: text };
    const accountId = recipientId === recipient ? owner : recipient;
    await receipts.accept({ agentId: recipientId, messageId, request, admit: async () => {
      await delivery.enqueue({ recipientId, messageId, text, activeTurnBehavior: "queue",
        author: { accountId, label: accountId }, fingerprint: fingerprintRequest(request) });
    } });
  }
  function submit() {
    if (!work) return "native";
    dispatch("submit", owner, { kind: "submit", to: recipient, task: "patch", lane: "review",
      after: [], input: "review this patch" });
    const [action] = dispatch("tick", "@host", { kind: "tick" }).actions;
    return action.id;
  }
  function enqueueWork(id) {
    if (!bridge) return enqueue("native", "review this patch");
    const input = bridge.submission(id);
    if (input) return enqueue(input.messageId, input.text);
  }
  async function close() {
    if (phase === "save") return;
    await delivery.close();
    receipts.close();
    database.close();
    work?.close();
  }
  return { database, store, receipts, delivery, work, bridge, submit, dispatch, enqueue, enqueueWork, errors, edits, flush, close, composer, edit,
    stop: () => signals.emit("stop", recipient), received: () => read(log), calls: () => read(calls) };
}

async function park(f, body) {
  const pause = Promise.withResolvers();
  const reserved = f.delivery.runInOrder(recipient, () => pause.promise);
  try {
    await body();
    f.stop();
  } finally {
    pause.resolve();
    await reserved;
  }
  await f.flush();
  const saved = await f.delivery.list(recipient);
  assert.ok(saved.held && saved.items.every(m => m.held));
  assert.deepEqual(f.received(), []);
  return saved.items.map(m => m.id);
}

async function hold() {
  const f = await open("hold");
  try {
    if (phase === "save") {
      const action = f.submit();
      const held = await park(f, async () => {
        await f.enqueue("keep-a", "first");
        await f.enqueueWork(action);
        await f.enqueue("keep-b", "second");
      });
      const id = kernel ? nativeId(action) : "native";
      assert.deepEqual(held, ["keep-a", id, "keep-b"]);
      if (kernel) {
        f.dispatch("stop", owner, { kind: "stop", task: "patch", epoch: 0 });
        assert.equal(f.work.read().graph.tasks[0].status, "cancelled");
      }
      return { action, id, held: held.map(v => v === id ? "cancel" : v) };
    }
    const { id, action, held } = prior.hold;
    assert.ok((await f.delivery.list(recipient)).held);
    assert.deepEqual(f.received(), []);
    if (kernel) assert.equal(f.bridge.submission(action), undefined);
    assert.equal((await f.delivery.withdraw(recipient, id)).status, "withdrawn");
    const released = await f.delivery.promote(recipient, "keep-b", "steer");
    assert.equal(released.status, "promoted");
    const promoted = await released.dispatched;
    await f.flush();
    return { held, promoted, effects: f.received().map(r => r.messageIds),
      edit: f.edits[0], queued: (await f.store.listAll()).length };
  } finally {
    await f.close();
  }
}

async function reopen() {
  const f = await open("reopen");
  try {
    if (phase === "save") {
      const action = f.submit();
      const held = await park(f, async () => {
        await f.enqueue("keep-a", "first");
        await f.enqueueWork(action);
        await f.enqueue("keep-b", "second");
        await f.enqueue("editable", "edit before dispatch");
      });
      const submission = f.bridge?.submission(action);
      const id = submission?.messageId ?? "native";
      return { action, id, ticket: submission?.cancellation, held: held.map(v => v === id ? "cancel" : v) };
    }
    const { action, id, ticket, held } = prior.reopen;
    const queue = await f.delivery.list(recipient);
    assert.ok(queue.held && queue.items.every(m => m.held));
    assert.deepEqual(queue.items.map(m => m.id), ["keep-a", id, "keep-b", "editable"]);
    const cancel = authority => f.bridge
      ? f.bridge.cancelQueued(f.delivery, ticket, authority)
      : f.delivery.withdraw(recipient, id);
    if (kernel) {
      const before = f.work.read();
      await assert.rejects(cancel(facts("intruder")));
      await assert.rejects(f.bridge.cancelQueued(f.delivery, { ...ticket, epoch: 1 }, facts(owner)));
      await assert.rejects(f.bridge.cancelQueued(f.delivery, { ...ticket, actionId: "keep-a" }, facts(owner)));
      await assert.rejects(cancel({ ...facts(owner), authorized: false }));
      await assert.rejects(cancel({ ...facts(owner), targets: {
        worker: { ...targets.worker, instance: "replacement" },
      } }));
      assert.deepEqual(f.work.read(), before);
      assert.deepEqual(await f.delivery.list(recipient), queue);
    }
    const cancellation = (await cancel(facts(owner))).status;
    if (kernel) await assert.rejects(f.bridge.cancelQueued(f.delivery,
      { ...ticket, actionId: "unrelated" }, facts(owner)));
    const replay = (await cancel(facts(owner))).status;
    if (kernel) {
      assert.equal(f.work.read().graph.tasks[0].status, "cancelled");
      assert.equal(f.bridge.submission(action), undefined);
    }
    await f.edit("editable");
    const restored = f.composer.draft;
    f.composer.draft = "unsent draft";
    assert.deepEqual(f.calls(), []);
    await f.enqueue("new", "continue");
    await f.flush();
    assert.deepEqual(f.errors, []);
    if (kernel) assert.equal(f.work.read().graph.tasks[0].status, "cancelled");
    return { held, dispatches: f.calls(), received: f.received().map(r => r.messageIds),
      queued: (await f.store.listAll()).length, restored, ...f.composer, cancellation, replay };
  } finally {
    await f.close();
  }
}

async function admission(beforeEnqueue) {
  const name = beforeEnqueue ? "intent" : "admission";
  const f = await open(name);
  try {
    if (phase === "save") {
      const id = f.submit();
      if (beforeEnqueue) return { id, queuedBefore: (await f.store.listAll()).length, effectsBefore: f.received().length };
      const saved = await park(f, () => f.enqueueWork(id));
      return { id: saved[0], queuedBefore: saved.length, effectsBefore: f.received().length,
        ticket: f.bridge?.submission(id).cancellation };
    }
    const { id, queuedBefore, effectsBefore } = prior[name];
    if (beforeEnqueue) {
      await f.enqueueWork(id);
    } else {
      const release = await f.delivery.promote(recipient, id, "steer");
      assert.deepEqual(await release.dispatched, [id]);
    }
    await f.flush();
    assert.deepEqual(f.errors, []);
    if (kernel) assert.equal(f.work.read().graph.tasks[0].status, "active");
    return { queuedBefore, effectsBefore, effectsAfter: f.received().length, queuedAfter: (await f.store.listAll()).length };
  } finally {
    await f.close();
  }
}

async function loss() {
  const f = await open("loss");
  try {
    if (phase === "save") {
      f.database.write(sql => sql.exec(`CREATE TEMP TRIGGER fail_receipt BEFORE INSERT ON message_receipts
        WHEN NEW.state='completed' BEGIN SELECT RAISE(ABORT, 'injected receipt failure'); END;`));
      const id = f.submit();
      await f.enqueueWork(id);
      await f.flush();
      assert.equal(f.received().length, 1);
      assert.equal(f.errors.length, 1);
      assert.match(f.errors[0], /injected receipt failure/);
      return { id, failure: "injected receipt failure", queued: (await f.store.listAll()).length,
        saved: f.database.read(sql => sql.get("SELECT count(*) AS n FROM message_receipts").n) };
    }
    const { id, ...lost } = prior.loss;
    if (kernel) {
      f.work.recover(facts());
      assert.equal(f.work.unresolved(facts()).length, 1);
    }
    const pending = mode === "native-pending";
    if (pending) await assert.rejects(f.enqueueWork(id), /agent_request_outcome_unknown/);
    else await f.enqueueWork(id);
    await f.flush();
    const state = kernel ? f.work.read().graph.tasks[0].status :
      f.database.read(sql => sql.get("SELECT state FROM message_receipts").state);
    let afterEvidence = null;
    if (pending) {
      const [proof] = f.received();
      assert.deepEqual([proof.recipientId, proof.instance, proof.accountId, proof.messageIds, proof.text],
        [recipient, "worker-1", owner, [id], "review this patch"]);
      await f.receipts.complete({ agentId: recipient, messageId: id,
        fingerprint: fingerprintRequest({ prompt: proof.text }) });
      afterEvidence = f.database.read(sql => sql.get("SELECT state FROM message_receipts").state);
      await f.enqueueWork(id);
      await f.flush();
    }
    if (kernel) {
      const [proof] = f.received();
      const original = { ...proof, messageId: proof.messageIds[0] };
      assert.throws(() => f.bridge.confirm({ ...original, instance: "old" }));
      f.bridge.confirm(original);
      assert.deepEqual(f.work.unresolved(facts()), []);
    }
    return { ...lost, state, attempts: f.calls().length, effects: f.received().length,
      afterEvidence: kernel ? f.work.read().graph.tasks[0].status : afterEvidence,
      workCompleted: kernel ? f.work.read().graph.tasks[0].result !== undefined : false };
  } finally {
    await f.close();
  }
}

async function expiry() {
  const f = await open("expiry");
  try {
    const table = new MessageReceiptsTable(f.database);
    assert.equal(RECEIPT_RETENTION_MS, 14 * 86_400_000);
    const now = Date.now();
    const cutoff = now - RECEIPT_RETENTION_MS;
    table.importReceipts(["old", "at-limit", "pending"].map((key, i) => ({
      key, receipt: { agentId: recipient, fingerprint: key, state: i === 2 ? "pending" : "completed" },
      updatedAtMs: cutoff - (i === 1 ? 0 : 1),
    })));
    const pruned = table.pruneCompleted(cutoff, 5000);
    const retained = f.database.read(sql =>
      sql.all("SELECT receipt_key FROM message_receipts ORDER BY receipt_key").map(r => r.receipt_key));
    return { retained, pruned };
  } finally {
    await f.close();
  }
}

const file = join(dir, "checkpoint.json");
const prior = phase === "restart" ? JSON.parse(readFileSync(file, "utf8")) : null;
const output = { hold: await hold(), reopen: await reopen(), intent: await admission(true),
  admission: await admission(false), loss: await loss() };
for (const name of ["handoff", "stopped"]) {
  output[name] = await handoff({ name, open, facts, mode, prior: prior?.[name], dir });
}
if (!prior) {
  writeFileSync(file, JSON.stringify(output), { flag: "wx", flush: true });
  writeSync(1, "intent,admission,held,receipt-failure,handoff,stopped");
  process.kill(process.pid, "SIGKILL");
} else {
  output.expiry = await expiry();
  console.log(JSON.stringify({ ...output, elapsedNs: Number(process.hrtime.bigint() - start),
    maxRSSKiB: process.resourceUsage().maxRSS }));
}
