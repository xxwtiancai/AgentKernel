import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { createMemoryDeviceKeyStore, generateDeviceKeypair } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { WebSocket } from "ws";
import { activate } from "./prepare.mjs";
import { openChannel } from "../managed/review/server/review/channel.mjs";
import { hash, openAdoption } from "./adopt.mjs";
import { acknowledge } from "./gateway.mjs";

const [, , out, trial] = process.argv;
const home = process.env.HOME;
const plugin = "ak-review";
const directory = join(home, "plugin-data", plugin);
const permissions = ["workspace.read", "workspace.write"];
const agent = randomUUID(), instance = randomUUID();
const keys = [0, 1, 2].map(() => createMemoryDeviceKeyStore(generateDeviceKeypair()));
const deliveries = new Map();
const classified = new Map();
const result = { crash: trial !== "normal", batches: [], switches: [], replays: 0 };
let phase, worker, timer, exited, endpoint, admin, sender, peer, scope, app, channel, old;
const save = () => writeFileSync(join(out, "case.json"), JSON.stringify(result) + "\n", { mode: 0o600 });
async function bounded(promise, name) {
  phase = name;
  let timeout;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error("Timed out at " + name)), 30000);
    })]);
  } finally { clearTimeout(timeout); }
}
async function connect(i, invite) {
  const client = new DaemonClient({
    url: "ws://" + endpoint + "/ws", clientId: "local-device-" + i, appVersion: "0.23.1",
    deviceKeyStore: keys[i], ...(invite && { invite }), reconnect: { enabled: false },
    capabilities: { [CLIENT_CAPS.deviceAuth]: true, [CLIENT_CAPS.evolvableHelloRejection]: true,
      [CLIENT_CAPS.projectlessWorkspaces]: true, [CLIENT_CAPS.ownedSubscriptions]: true },
    webSocketFactory: (url, options) => new WebSocket(url, options?.protocols, { headers: options?.headers }),
  });
  await bounded(client.connect(), "connect");
  return client;
}

async function launch() {
  const ready = Promise.withResolvers();
  worker = fork(resolve("src/server/daemon-worker.ts"), [], {
    execArgv: ["--import", "tsx"], silent: true, env: {
      PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
      PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
      PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
      CODEX_HOME: join(home, ".codex"), AK_REVIEW_AGENT: agent, AK_REVIEW_INSTANCE: instance,
    },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  exited = once(worker, "exit");
  worker.on("message", msg => {
    if (msg.type === "paseo:ready") ready.resolve(msg.listen);
    if (msg.type === "ak:classified") {
      assert.ok(!classified.has(msg.row.message));
      classified.set(msg.row.message, msg.row);
    }
    if (msg.type === "ak:delivered") deliveries.get(msg.id)?.resolve(msg);
    if (msg.type === "ak:failure") {
      result.admissionFailure = msg.stage;
      deliveries.get(msg.id)?.resolve({ fingerprint: false });
    }
  });
  timer = setInterval(() => {
    if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
  }, 500);
  endpoint = await bounded(Promise.race([ready.promise, exited.then(() => null)]), "launch");
  assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
  admin = await connect(0);
}
const control = (device, input) => bounded(device.invokePluginRpc(plugin, "review.control", input), input.op);
const next = async device => (await device.invokePluginRpc(plugin, "review.next", {})).item;
const ack = (device, id) => device.invokePluginRpc(plugin, "review.ack", { id });
const actor = async client => (await bounded(client.getAccessStatus(), "identity")).currentAccount;
const activeScope = async () => (await admin.invokePluginRpc(plugin, "review.scope", {})).scope;
async function invite(index) {
  const { token } = await admin.createAccessInvitation({
    targetKind: "new_account", targetLabel: "Editor " + index, targetPermissions: permissions,
  });
  return connect(index, token);
}
function open() {
  channel = openChannel(directory, scope);
  app = openAdoption(directory, scope, agent, instance);
}
async function close(crash) {
  app.close();
  channel.close();
  if (crash) {
    assert.ok(worker.kill("SIGKILL"));
    assert.deepEqual(await bounded(exited, "interrupt"), [null, "SIGKILL"]);
  }
  for (const client of [sender, peer, admin]) await client.close();
  if (!crash) {
    worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
    assert.deepEqual(await bounded(exited, "shutdown"), [0, null]);
  }
  clearInterval(timer);
}

function queues() {
  const db = new DatabaseSync(join(home, "paseo.db"), { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    const count = sql => db.prepare(sql).get(agent).n;
    return {
      completed: count("SELECT count(*) n FROM message_receipts WHERE agent_id=? AND state='completed'"),
      queued: count("SELECT count(*) n FROM agent_message_queue_items WHERE recipient_id=?"),
      next: db.prepare("SELECT next_seq FROM agent_message_queue_recipients WHERE recipient_id=?").get(agent)?.next_seq ?? 1,
    };
  } finally { db.close(); }
}

async function suspend(ticket) {
  const child = fork(new URL("./stale.mjs", import.meta.url), [], { execArgv: [], timeout: 60000 });
  old = child;
  const ready = once(child, "message");
  const status = once(child, "exit");
  child.send({ directory, scope, agent, instance, ticket, actor: await actor(sender) });
  const [claimed] = await bounded(ready, "old owner");
  const owner = await actor(sender);
  const prior = app.inspect(owner, ticket.task);
  assert.deepEqual(claimed, { claimId: prior.claimId, phase: "claiming", generation: 2 });
  assert.equal(prior.phase, "claiming");
  assert.ok(child.kill("SIGSTOP"));
  for (let i = 0; i < 100; i++) {
    if (/^State:\s+T/m.test(readFileSync("/proc/" + child.pid + "/status", "utf8"))) break;
    await delay(10);
  }
  assert.match(readFileSync("/proc/" + child.pid + "/status", "utf8"), /^State:\s+T/m);
  await admin.updateAccessAccount({ accountId: owner.id, permissions: ["workspace.read"] });
  assert.ok(!(await actor(sender)).permissions.includes("workspace.write"));
  app.revokeClaim(await actor(admin), prior);
  const resumed = once(child, "message");
  assert.ok(child.kill("SIGCONT"));
  child.send("resume");
  const [early] = await bounded(resumed, "revoked endpoint");
  assert.deepEqual(early, { refusal: "stale", endpoint: "stale" });
  await admin.updateAccessAccount({ accountId: owner.id, permissions });
  assert.ok((await actor(sender)).permissions.includes("workspace.write"));
  return async () => {
    const replacement = app.inspect(await actor(sender), ticket.task);
    assert.notEqual(replacement.claimId, prior.claimId);
    assert.equal(replacement.phase, "captured");
    const call = readFileSync(join(directory, "reviewer.jsonl"), "utf8").trimEnd().split("\n")
      .map(line => JSON.parse(line)).find(r => r.call === replacement.call);
    assert.equal(call.message, prior.message);
    const message = once(child, "message");
    child.send(call);
    const [late] = await bounded(message, "stale check");
    assert.deepEqual(await bounded(status, "stale exit"), [0, null]);
    old = undefined;
    assert.deepEqual(app.inspect(await actor(sender), ticket.task), replacement);
    return { stopped: true, prior: prior.claimId, replacement: replacement.claimId,
      call: call.call, early, late };
  };
}

const docs = [Buffer.from("red\ngreen\nred\n"), Buffer.from("orange\nblue\nblue\nblue\n")];
const blocked = { code: "review_denied" };
async function batch(index, mode, delivery) {
  const owner = await actor(sender);
  const reviewer = await actor(peer);
  const start = queues();
  const before = channel.store.read();
  const jobs = [];
  const managed = mode === "managed";
  const declarations = docs.map((bytes, i) => app.submit(owner, reviewer, index + "-" + i, bytes));
  const [first] = declarations;
  if (index) app.switchDelivery(index - 1, delivery);
  const row = { mode: app.policy().mode, delivery: app.deliveryState().mode, jobs, rejected: 0 };
  assert.equal(row.mode, mode);
  assert.equal(row.delivery, delivery);
  result.batches.push(row);
  assert.equal(app.prepare(owner, first.task, docs[0]), null);
  if (mode === "shadow") assert.equal(app.compare(owner, first.task), "waiting");
  if (managed) {
    assert.throws(() => app.switchMode(2, "native"), { code: "drain_required" });
    result.switches.push("drain_required");
  }
  let resume;
  for (const i of [1, 0]) {
    const { task, question } = declarations[i];
    const answer = { op: "answer", question, body: "Reviewed" };
    if (managed) {
      await assert.rejects(control(sender, answer), /Unavailable review/);
      assert.equal((await control(peer, answer)).status, "applied");
      assert.equal((await control(peer, answer)).status, "duplicate");
      assert.equal((await control(peer, { ...answer, body: "changed" })).status, "conflict");
    } else {
      assert.throws(() => app.answer(owner, question, answer.body), blocked);
      assert.equal(app.answer(reviewer, question, answer.body), "applied");
      assert.equal(app.answer(reviewer, question, answer.body), "duplicate");
      assert.equal(app.answer(reviewer, question, "changed"), "conflict");
    }
    row.rejected++;
    let ticket;
    if (i === 1) {
      const frame = Object.freeze({ waiting: first.task, start: task, peerState: "idle" });
      if (mode === "shadow") {
        const snapshot = () => hash(readFileSync(join(directory, "operations.sqlite")));
        const prior = snapshot();
        assert.deepEqual(app.preview(owner, reviewer, frame), { start: "ready", question: "queue" });
        assert.equal(snapshot(), prior);
        row.previewUnchanged = true;
      }
      ticket = app.step(owner, reviewer, frame, docs[i]);
      assert.equal(app.question(owner), null);
      const notice = app.question(reviewer);
      assert.equal(notice.task, first.task);
      assert.equal(notice.question, first.question);
      assert.equal(notice.artifact, first.artifact);
      assert.throws(() => app.ackQuestion(owner, notice.id), blocked);
      assert.throws(() => app.switchDelivery(index, "native"), { code: "drain_required" });
      appendFileSync(join(out, "questions.jsonl"), JSON.stringify({ ...notice, recipient: hash(reviewer.id) }) +
        "\n", { mode: 0o600, flush: true });
      assert.equal(app.ackQuestion(reviewer, notice.id), "applied");
      assert.equal(app.ackQuestion(reviewer, notice.id), "duplicate");
      assert.equal(app.question(reviewer), null);
      row.questionPosition = app.deliveryState().position;
    } else ticket = app.prepare(owner, task, docs[i]);
    assert.ok(ticket);
    if (managed && i === 1) resume = await suspend(ticket);
    const send = device => device.sendMessage(agent, ticket.body, { activeTurnBehavior: "queue", messageId: ticket.message });
    await assert.rejects(bounded(send(peer), "wrong sender"), /Unavailable review/);
    row.rejected++;
    const done = Promise.withResolvers();
    deliveries.set(ticket.message, done);
    if (managed) {
      await assert.rejects(control(peer, { op: "dispatch", action: ticket.action }), /Unavailable review/);
      assert.deepEqual(await control(sender, { op: "dispatch", action: ticket.action }),
        { message: ticket.message, status: "submitted" });
    } else {
      const receipt = await bounded(send(sender), "native");
      assert.equal(receipt.messageId, ticket.message);
    }
    assert.equal((await bounded(done.promise, "private receiver")).fingerprint, true);
    deliveries.delete(ticket.message);
    const saved = app.inspect(owner, task);
    assert.equal(saved.phase, "captured");
    const job = { task, question, label: i ? "second" : "first", artifact: saved.artifact,
      message: saved.message, call: saved.call, preview: ticket.preview };
    if (managed) {
      const proof = readFileSync(join(directory, "reviewer.jsonl"), "utf8").trimEnd().split("\n")
        .map(line => JSON.parse(line)).find(record => record.message === saved.message);
      const current = await actor(sender);
      assert.deepEqual(saved.reportBinding, proof.binding);
      const turn = channel.store.read().graph.attempts.find(execution => execution.task === task);
      assert.equal(classified.get(saved.message).claimId, proof.claimId);
      job.attempt = hash(turn.id);
      job.grant = hash(turn.grant);
      const image = () => hash(readFileSync(join(directory, "operations.sqlite")));
      const beforeReport = image();
      job.binding = proof.binding;
      job.capture = {
        applied: classified.get(saved.message).decision,
        denied: app.capture(saved, null, reviewer),
        unknown: app.capture({ ...saved, message: randomUUID() }, proof, current),
        stale: app.capture(saved, { ...proof, binding: { ...proof.binding, instance: "previous-connection" } }, current),
        duplicate: app.capture(saved, proof, current),
        conflict: app.capture(saved, { ...proof, summary: { lines: -1 } }, current),
      };
      assert.equal(image(), beforeReport);
    } else assert.ok(!classified.has(saved.message));
    jobs.push(job);
    if (i === 1) row.pendingBlocked = app.prepare(owner, first.task, docs[0]) === null;
    save();
  }
  for (let n = 0; n < 100 && queues().queued; n++) await delay(10);
  const after = queues();
  assert.equal(after.queued, 0);
  row.progress = after.next - start.next;
  row.kernelChanged = channel.store.read().graph.revision !== before.graph.revision;
  if (!managed) assert.deepEqual(channel.store.read(), before);
  return resume;
}

async function settle(row) {
  const owner = await actor(sender);
  const reviewer = await actor(peer);
  for (const ticket of row.jobs.toReversed()) {
    const { task, message } = ticket;
    const capture = { op: "collect", message };
    if (row.mode === "managed") {
      await assert.rejects(control(peer, capture), /Unavailable review/);
      assert.equal((await control(sender, capture)).status, "applied");
      assert.equal((await control(sender, capture)).status, "duplicate");
    }
    assert.throws(() => app.collect(reviewer, task), blocked);
    assert.equal(app.collect(owner, task), "applied");
    assert.equal(app.collect(owner, task), "duplicate");
    result.replays++;
    const current = app.inspect(owner, task);
    const item = row.mode === "managed" ? await next(sender)
      : app.next(owner);
    assert.equal(item.task, task);
    assert.equal(item.body, current.output);
    appendFileSync(join(out, "inbox.jsonl"), JSON.stringify({ task, message, notification: item.id,
      recipient: hash(owner.id), summary: JSON.parse(item.body) }) + "\n", { mode: 0o600, flush: true });
    if (row.mode === "managed") {
      assert.equal(await next(peer), null);
      const beforeAck = channel.store.read();
      const confirm = (device, receipt, message) =>
        bounded(acknowledge(device, receipt, message), "authenticated acknowledgment");
      ticket.ack = {
        denied: await confirm(peer, ticket, item),
        unknown: await confirm(sender, { ...ticket, task: randomUUID() }, item),
        stale: await confirm(sender, { ...ticket, binding: { ...ticket.binding, grant: "old-grant" } }, item),
        conflict: await confirm(sender, ticket, { ...item, body: "other review" }),
      };
      assert.deepEqual(channel.store.read(), beforeAck);
      ticket.ack.applied = await confirm(sender, ticket, item);
      const committed = channel.store.read();
      ticket.ack.duplicate = await confirm(sender, ticket, item);
      assert.deepEqual(channel.store.read(), committed);
      assert.equal((await ack(sender, item.id)).status, "duplicate");
    } else {
      assert.equal(app.next(reviewer), null);
      assert.equal(app.ack(owner, task, item.id), "applied");
      assert.equal(app.ack(owner, task, item.id), "duplicate");
    }
  }
}

try {
  await launch();
  await admin.patchDaemonConfig({ pluginsEnabled: true });
  assert.equal((await admin.installDirectoryPlugin(resolve("managed/review"))).status, "running");
  await admin.setAccessPolicy({ mode: "protected" });
  await activate(admin, plugin);
  scope = await activeScope();
  assert.match(scope, /^[a-f0-9]{64}$/);
  result.scope = scope;
  result.instance = hash(JSON.stringify([agent, instance]));
  sender = await invite(1);
  peer = await invite(2);
  const owner = (await actor(sender)).id;
  const reviewer = (await actor(peer)).id;
  result.owner = hash(owner);
  result.distinct = owner !== reviewer;
  const workspace = await bounded(admin.createWorkspace({
    source: { kind: "managed_directory" }, workspaceId: "wks_0123456789abcdef",
    title: "Private review", agent: { provider: "codex", agentId: agent }, idempotencyKey: "documents",
  }), "workspace");
  assert.equal(workspace.error, null);
  assert.equal(workspace.creation.agentId, agent);
  open();
  result.reviewer = hash(reviewer);
  await batch(0, "native", "native");
  await settle(result.batches[0]);
  result.switches.push(app.switchMode(0, "shadow").generation);
  await batch(1, "shadow", "shadow");
  await settle(result.batches[1]);
  result.switches.push(app.switchMode(1, "managed").generation);
  const resume = await batch(2, "managed", "native");
  result.switches.push(app.switchMode(2, "native").generation);
  assert.throws(() => app.switchMode(2, "managed"), { code: "stale" });
  result.switches.push("stale");
  result.stale = await resume();
  const managed = result.batches[2];
  const authenticated = await actor(sender);
  result.disabledBeforeDrain = managed.jobs.every(t => app.inspect(authenticated, t.task).phase === "captured");
  if (result.crash) {
    const before = worker.pid;
    await close(true);
    await launch();
    assert.equal(await activeScope(), scope);
    sender = await connect(1);
    peer = await connect(2);
    result.interruption = { before, after: worker.pid, signal: "SIGKILL" };
    open();
  }
  result.accountRestored = (await actor(sender)).id === owner && (await actor(peer)).id === reviewer;
  result.epochAfter = app.policy().generation;
  await batch(3, "native", "managed");
  await settle(result.batches[3]);
  const claim = { op: "collect", message: managed.jobs[0].message };
  await admin.updateAccessAccount({ accountId: owner, permissions: ["workspace.read"] });
  await assert.rejects(control(sender, claim), { code: "access_denied" });
  result.revoked = true;
  await admin.updateAccessAccount({ accountId: owner, permissions });
  await assert.rejects(control(peer, claim), /Unavailable review/);
  result.wrongReceipt = true;
  await settle(managed);
  const state = channel.store.read();
  result.managed = { accepted: state.graph.mail.filter(m => m.kind === "result" && m.delivery === "accepted").length,
    held: state.graph.attempts.filter(a => a.grant).length, answered: state.gates.filter(g => g.answer).length };
  result.native = queues();
  await close(false);
  copyFileSync(join(directory, "reviewer.jsonl"), join(out, "reviewer.jsonl"));
  result.finished = true;
} catch (error) {
  result.failure = { phase, name: error.name, code: error.code,
    location: error.stack?.match(/live\.mjs:\d+:\d+/)?.[0] };
  console.error("Adoption failed", result.failure);
  process.exitCode = 1;
} finally {
  if (old?.exitCode === null && !old.signalCode) old.kill("SIGKILL");
  clearInterval(timer);
  if (worker?.exitCode === null && !worker.signalCode) worker.kill("SIGKILL");
  save();
}
