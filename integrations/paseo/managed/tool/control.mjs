import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createMemoryDeviceKeyStore, generateDeviceKeypair } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { WebSocket } from "ws";
import { openChannel, reviewFacts } from "./managed/review/server/review/channel.mjs";
import { bindReceipts } from "./managed/receipts/bridge.mjs";
import { startMeter } from "./meter.mjs";
import { activate } from "./prepare.mjs";

const home = process.env.HOME;
const out = process.argv[2];
const model = "qwen3:4b-instruct-2507-q4_K_M";
const agent = randomUUID();
const instance = randomUUID();
let scope;
const host = "@host";
const plugin = "ak-review";
const directory = join(home, "plugin-data", plugin);
mkdirSync(directory, { recursive: true });
let channel;
const facts = actor => reviewFacts(actor, agent, instance);
const offline = process.argv[3] === "route";
const denied = [];
const firewall = createServer((request, response) => {
  denied.push(request.method === "POST" && request.url === "/v1/responses");
  request.resume();
  response.writeHead(403).end();
});
if (offline) {
  firewall.listen(11435, "127.0.0.1");
  await once(firewall, "listening");
}
const meter = offline ? null : await startMeter(out);
const result = { model, isolated: false, queued: [], tools: [], settled: [], turns: [], rejected: 0 };
const steps = [];
function save() {
  writeFileSync(join(out, offline ? "route.json" : "observed.json"),
    JSON.stringify({ ...result, steps, denied, usage: meter?.summary() }) + "\n", { mode: 0o600 });
}
const digest = value => createHash("sha256").update(value).digest("hex");

const sources = [];
const calls = [];
const patches = ["elm oak pine | pine elm", "apple lime pear | pear apple"];
const permissions = ["workspace.read", "workspace.write"];
const keys = [0, 1, 2].map(() => createMemoryDeviceKeyStore(generateDeviceKeypair()));
let context, client, admin, peer, thread, pid, worker, exit, heartbeat, endpoint, seq = 0;
function apply(actor, fact) {
  return channel.store.apply({ schema: 2, id: String(++seq), scope, actor, fact }, facts(actor));
}
async function bounded(promise, phase, ms = 30000) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(phase + " timeout")), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}


async function launch() {
  const ready = Promise.withResolvers();
  worker = fork(resolve("src/server/daemon-worker.ts"), [], {
    execArgv: ["--import", "tsx"], silent: true,
    env: {
      PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
      CODEX_HOME: join(home, ".codex"), PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
      PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
      AK_REVIEW_AGENT: agent, AK_REVIEW_MODEL: model,
      AK_REVIEW_DIRECTORY: directory, AK_REVIEW_INSTANCE: instance,
    },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  exit = once(worker, "exit");
  heartbeat = setInterval(() => {
    if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
  }, 500);
  worker.on("message", msg => {
    if (msg.type === "paseo:ready") ready.resolve(msg.listen);
    if (msg.type?.startsWith("ak:")) observe(msg);
  });
  endpoint = await bounded(Promise.race([ready.promise, exit.then(() => null)]), "startup");
  assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
  admin = await connect(0);
}

async function connect(index, invite) {
  const user = new DaemonClient({
    url: "ws://" + endpoint + "/ws", clientId: "ak-reviewer-" + index, appVersion: "0.23.1",
    deviceKeyStore: keys[index], ...(invite && { invite }), reconnect: { enabled: false },
    capabilities: { [CLIENT_CAPS.deviceAuth]: true, [CLIENT_CAPS.evolvableHelloRejection]: true,
      [CLIENT_CAPS.projectlessWorkspaces]: true, [CLIENT_CAPS.ownedSubscriptions]: true },
    webSocketFactory: (url, options) => new WebSocket(url, options?.protocols, { headers: options?.headers }),
  });
  await bounded(user.connect(), "connect");
  return user;
}

async function identity(user, owner) {
  const who = (await bounded(user.getAccessStatus(), "identity")).currentAccount;
  if (owner) assert.equal(who.id, owner);
  assert.equal(who.service, false);
  assert.ok(who.permissions.includes("workspace.write"));
  assert.ok(!who.permissions.includes("automation.manage"));
  return who.id;
}

async function shutdown() {
  context = undefined;
  for (const user of [client, peer, admin]) await user.close();
  worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
  assert.deepEqual(await bounded(exit, "shutdown"), [0, null]);
  clearInterval(heartbeat);
}

async function interrupt(point) {
  context = undefined;
  const processId = worker.pid;
  clearInterval(heartbeat);
  assert.ok(worker.kill("SIGKILL"));
  assert.deepEqual(await bounded(exit, "interrupt"), [null, "SIGKILL"]);
  for (const user of [client, peer, admin]) await user.close();
  channel.close();
  channel = openChannel(directory, scope);
  await launch();
  assert.notEqual(worker.pid, processId);
  assert.equal((await admin.invokePluginRpc(plugin, "review.scope", {})).scope, scope);
  client = await connect(1);
  peer = await connect(2);
  await identity(client, sources[0].account);
  await identity(peer, sources[1].account);
  (result.interruptions ??= []).push({ point, before: processId, after: worker.pid, signal: "SIGKILL" });
  save();
}

async function next(user) {
  return (await bounded(user.invokePluginRpc(plugin, "review.next", {}), "notification")).item;
}

async function deliver(index) {
  if (index === 1) await assert.rejects(next(client), { code: "access_denied" });
  else assert.equal(await next(client), null);
  const item = await next(peer);
  assert.equal(item.task, "T" + index);
  assert.equal(item.body, calls[index].report.result);
  assert.match(item.id, /^ak2-[0-9a-f]{64}$/);
  const proof = { task: item.task, id: item.id, result: digest(item.body), recipient: digest(await identity(peer)) };
  appendFileSync(join(out, "inbox.jsonl"), JSON.stringify(proof) + "\n", { flush: true, mode: 0o600 });
  const ack = user => bounded(user.invokePluginRpc(plugin, "review.ack", { id: item.id }), "ack");
  if (index === 1) await assert.rejects(ack(client), { code: "access_denied" });
  else await assert.rejects(ack(client), /Unavailable notification/);
  assert.equal((await ack(peer)).status, "applied");
  assert.equal((await ack(peer)).status, "duplicate");
  assert.equal(await next(peer), null);
}

function invoke(user, command) {
  return bounded(user.invokePluginRpc(plugin, "review.control", command), command.op);
}

function bind(msg, task) {
  const { params, requestId } = msg;
  const { sender, raw, wire, ack, body, messageId, account } = task;
  if (task.chat || !result.isolated || !sender || !ack || !wire || raw.length !== 1 ||
      sender.body !== body || sender.owner !== account || sender.agent !== agent || msg.agent !== agent ||
      sender.ids.length !== 1 || sender.ids[0] !== messageId || task.bound ||
      wire.client !== messageId || wire.agent !== agent || wire.rpc !== ack.rpc ||
      wire.pid !== ack.pid || ack.error || raw[0].pid !== ack.pid ||
      (thread && thread !== wire.thread) || (pid && pid !== wire.pid)) return false;
  const text = params.arguments?.result;
  if (typeof text !== "string" || text.length > 100 || Object.keys(params.arguments).length !== 1) return false;
  const source = {
    account, epoch: 1, agent, instance, requestId, threadId: wire.thread, turnId: ack.turn,
    submitted: sender.ids,
    inputs: raw.map(item => ({ threadId: item.thread, turnId: item.turn,
      item: { type: "userMessage", id: item.id, clientId: item.client, content: item.content } })),
    tool: params,
  };
  const accepted = channel.receive(source, facts(host));
  if (accepted.outcome !== "bound") return false;
  thread = wire.thread;
  pid = wire.pid;
  task.bound = true;
  calls.push(accepted);
  result.tools.push({ thread: digest(thread), pid, request: requestId, turn: digest(ack.turn),
    message: messageId, call: digest(params.callId), result: digest(text.trim().toLowerCase()),
    rawResult: digest(text), artifact: digest(accepted.caller.artifact) });
  return true;
}

async function answer(msg, task) {
  let accepted = false;
  try {
    await identity(task.user, task.account);
    if (context === task) accepted = bind(msg, task);
  } catch { result.bindingError = true; }
  if (!accepted) result.rejected++;
  save();
  worker.send({ type: "ak:received", callId: msg.params.callId, requestId: msg.requestId, accepted });
}

function observe(msg) {
  steps.push(msg.type);
  if (msg.type === "ak:isolated" && msg.agent === agent) {
    result.isolated = true;
    result.localProvider = msg.local;
  }
  if (msg.type === "ak:rpc-error") result.rpcError = msg.code;
  save();
  if (!context) return;
  if (msg.type === "ak:sender") context.sender = msg;
  if (msg.type === "ak:wire") context.wire = msg.value;
  if (msg.type === "ak:reply") {
    context.ack = msg.value;
    if (msg.value.error) context.done.resolve({ status: "rpc-error" });
  }
  if (msg.type === "ak:input") context.raw.push(msg.value);
  if (msg.type === "ak:report") void answer(msg, context);
  if (msg.type === "ak:terminal") {
    result.turns.push(msg.value.status);
    context.done.resolve(msg.value);
  }
}

async function dispatch(task, viaPlugin) {
  const { user, account, messageId, body, action, chat } = task;
  context = { ...task, raw: [], done: Promise.withResolvers() };
  await identity(user, account);
  if (viaPlugin) {
    const receipt = await invoke(user, { op: "dispatch", action });
    assert.deepEqual(receipt, { message: messageId, status: "submitted" });
  } else {
    const receipt = await bounded(user.sendMessage(agent, body, { activeTurnBehavior: "queue", messageId }), "enqueue");
    assert.equal(receipt.messageId, messageId);
  }
  if (!chat) result.queued.push(messageId);
  const terminal = await bounded(context.done.promise, "turn", offline ? 30000 : 360000);
  assert.equal(terminal.status, offline ? "failed" : "completed");
  assert.equal(context.raw.length, 1);
  assert.equal(result.isolated, true);
  assert.equal(result.localProvider, true);
  const [raw] = context.raw;
  assert.equal(raw.client, messageId);
  assert.equal(raw.turn, context.ack.turn);
  assert.equal(raw.thread, context.wire.thread);
  assert.equal(raw.pid, terminal.pid);
  assert.equal(terminal.turn, raw.turn);
  assert.equal(terminal.thread, raw.thread);
  assert.equal(context.sender.owner, account);
  assert.deepEqual(context.sender.ids, [messageId]);
  assert.deepEqual(raw.content.map(p => p.text), [body]);
  if (chat) {
    assert.equal(terminal.thread, thread);
    assert.equal(terminal.pid, pid);
    assert.equal(context.bound, undefined);
    result.chat = { thread: digest(thread), turn: digest(terminal.turn), message: messageId };
  } else {
    if (!offline) assert.equal(context.bound, true);
    await bindReceipts(channel.store, () => facts(host)).delivered({ id: messageId, recipientId: agent },
      () => assert.equal(raw.client, messageId));
  }
  save();
  context = undefined;
}

async function settleReports() {
  assert.equal(calls.length, 2);
  const [a, b] = calls;
  const before = channel.store.read();
  assert.deepEqual(before.graph.tasks.map(t => t.status), ["cancelled", "active", "active"]);
  const bad = [
    [a.caller, b.report],
    [{ ...a.caller, artifact: b.caller.artifact }, a.report],
    [{ ...a.caller, callId: b.caller.callId }, a.report],
    [{ ...a.caller, epoch: b.caller.epoch + 1 }, a.report],
  ];
  for (const [caller, payload] of bad) {
    assert.throws(() => channel.reports.report(caller, payload, facts(agent)));
    assert.deepEqual(channel.store.read(), before);
  }
  result.crossChecks = bad.length;
  await interrupt("before-collection");
  assert.deepEqual(channel.store.read(), before);
  await identity(client, sources[0].account);
  await identity(peer, sources[1].account);
  result.reopened = true;
  const collect = i => ({ op: "collect", message: sources[i].messageId });
  await assert.rejects(invoke(peer, collect(0)), /Unavailable review/);
  await revoke(client, sources[0]);
  await assert.rejects(invoke(client, collect(0)), { code: "access_denied" });
  assert.deepEqual(channel.store.read(), before);
  result.deniedCollect = true;
  result.recipient = digest(sources[1].account);
  for (const index of [1, 0]) {
    const user = peer;
    const { messageId, account } = sources[index];
    if (index === 0) {
      await admin.updateAccessAccount({ accountId: account, permissions });
      await identity(client, account);
      const successor = await identity(peer, sources[1].account);
      const move = { op: "handoff", task: "T0", epoch: 0 };
      await assert.rejects(invoke(client, move), /Unauthorized transfer/);
      channel.allowHandoff(move.task, move.epoch, account, successor);
      assert.equal((await invoke(client, move)).status, "applied");
      await assert.rejects(invoke(client, collect(0)), /Unavailable review/);
      await assert.rejects(invoke(client, { ...move, op: "stop", epoch: 1 }), /Unavailable review/);
      result.handoff = true;
    }
    await identity(user, sources[1].account);
    const receipt = await invoke(user, collect(index));
    assert.deepEqual(receipt, { message: messageId, status: "applied" });
    const state = channel.store.read();
    const delivered = state.graph.mail.at(-1);
    assert.equal(delivered.body, calls[index].report.result);
    assert.equal(delivered.to, sources[1].account);
    result.settled.push(delivered.task);
    assert.deepEqual(await invoke(user, collect(index)), { message: messageId, status: "duplicate" });
    assert.deepEqual(channel.store.read(), state);
    apply(host, { kind: "release", grant: calls[index].report.grant });
    if (index === 0) await interrupt("after-settlement");
    await deliver(index);
    save();
  }
  const notifications = channel.store.read().graph.mail.filter(m => m.kind === "result");
  assert.deepEqual(notifications.map(m => [m.task, m.delivery]), [["T1", "accepted"], ["T0", "accepted"]]);
  await admin.reloadPlugin(plugin);
  assert.equal((await invoke(peer, collect(0))).status, "duplicate");
  await admin.removePlugin(plugin);
  assert.equal((await admin.installDirectoryPlugin(resolve("managed/review"))).status, "running");
  await assert.rejects(invoke(peer, collect(0)), /Inactive installation/);
  await activate(admin, plugin);
  const replacement = await admin.invokePluginRpc(plugin, "review.scope", {});
  assert.notEqual(replacement.scope, scope);
  await assert.rejects(invoke(peer, collect(0)), /Unavailable review/);
  result.isolatedReinstall = true;
}

async function checkGate([owner, reviewer]) {
  const task = "held";
  const question = randomUUID();
  const gate = { kind: "gate", task, epoch: 0, id: question, to: reviewer };
  assert.equal(apply(owner, { kind: "submit", task, lane: task, to: agent,
    input: "Check another document", after: [] }).outcome, "applied");
  assert.equal(apply(owner, gate).outcome, "applied");
  assert.deepEqual(apply(host, { kind: "tick" }).actions, []);
  const answer = { op: "answer", question, body: "Use revision 2" };
  await assert.rejects(invoke(client, answer), /Unavailable review/);
  await assert.rejects(invoke(peer, { ...answer, question: randomUUID() }), /Unavailable review/);
  assert.equal((await invoke(peer, answer)).status, "applied");
  assert.equal((await invoke(peer, answer)).status, "duplicate");
  assert.equal((await invoke(peer, { ...answer, body: "Use revision 3" })).status, "conflict");
  const stop = { op: "stop", task, epoch: 0 };
  await assert.rejects(invoke(peer, stop), /Unavailable review/);
  assert.equal((await invoke(client, stop)).status, "applied");
  assert.equal((await invoke(client, stop)).status, "duplicate");
  assert.deepEqual(apply(host, { kind: "tick" }).actions, []);
  const state = channel.store.read();
  assert.equal(state.graph.tasks[0].status, "cancelled");
  assert.equal(state.gates[0].answer, answer.body);
  assert.equal(state.graph.attempts.length, 0);
  result.stoppedBeforeDispatch = true;
}

async function revoke(user, item) {
  await admin.updateAccessAccount({ accountId: item.account, permissions: ["workspace.read"] });
  await assert.rejects(bounded(user.sendMessage(agent, item.body, {
    activeTurnBehavior: "queue", messageId: item.messageId,
  }), "revoked send"), { code: "access_denied" });
  await assert.rejects(invoke(user, { op: "dispatch", action: item.action }), { code: "access_denied" });
  result.deniedBoth = true;
}

try {
  await launch();
  await admin.patchDaemonConfig({ pluginsEnabled: true });
  const installation = await admin.installDirectoryPlugin(resolve("managed/review"));
  assert.equal(installation.status, "running");
  await admin.setAccessPolicy({ mode: "protected" });
  await activate(admin, plugin);
  ({ scope } = await admin.invokePluginRpc(plugin, "review.scope", {}));
  assert.match(scope, /^[0-9a-f]{64}$/);
  channel = openChannel(directory, scope);
  async function invite(index) {
    const request = await admin.createAccessInvitation({
      targetKind: "new_account", targetLabel: "Reviewer " + index, targetPermissions: permissions,
    });
    return connect(index, request.token);
  }
  client = await invite(1);
  peer = await invite(2);
  const accounts = [await identity(client), await identity(peer)];
  assert.notEqual(accounts[0], accounts[1]);
  result.distinctAccounts = true;
  const workspace = await bounded(admin.createWorkspace({
    source: { kind: "managed_directory" }, workspaceId: "wks_0123456789abcdef",
    title: "Review", agent: { provider: "codex", agentId: agent }, idempotencyKey: "one",
  }), "workspace");
  assert.equal(workspace.error, null);
  assert.equal(workspace.creation.agentId, agent);
  await checkGate(accounts);
  const data = offline ? [patches[0], patches[0]] : patches;
  for (const [index, patch] of data.entries()) {
    const [left, right] = patch.split(" | ");
    const body = "REVIEW\nLeft list: " + left + "\nRight list: " + right +
      "\nWhich identifier appears in the left list but never in the right list? Call ak_report with only that identifier.";
    const task = "T" + index;
    const account = accounts[index];
    const decision = channel.store.apply({
      schema: 2, scope, id: "same-operation", actor: account,
      fact: { kind: "submit", to: agent, task, lane: task, input: body, after: [] },
    }, facts(account));
    assert.equal(decision.outcome, "applied");
  }
  const starts = apply(host, { kind: "tick" }).actions;
  assert.equal(starts.length, 2);
  for (const [index, action] of starts.entries()) {
    const account = accounts[index];
    const { text: body, messageId } = channel.prepare(action.id, account, Buffer.from(data[index]));
    writeFileSync(join(directory, messageId), data[index], { mode: 0o600, flag: "wx" });
    sources.push({ account, user: index === 0 ? client : peer, messageId, body, action: action.id });
  }
  assert.notEqual(sources[0].messageId, sources[1].messageId);
  await assert.rejects(invoke(peer, { op: "dispatch", action: sources[0].action }), /Unavailable review/);
  async function rejectOtherSender() {
    const { body, messageId } = sources[0];
    await assert.rejects(bounded(peer.sendMessage(agent, body, { messageId, activeTurnBehavior: "queue" }),
      "wrong sender"), /Unavailable review/);
    result.rejectedSenders = (result.rejectedSenders ?? 0) + 1;
  }
  await rejectOtherSender();
  if (offline) {
    assert.equal(sources[0].body, sources[1].body);
    await dispatch(sources[0], false);
    await rejectOtherSender();
    await revoke(client, sources[0]);
    await dispatch(sources[1], true);
    assert.deepEqual(denied, [true, true]);
  } else {
    await dispatch(sources[0], true);
    await rejectOtherSender();
    await dispatch({ user: client, account: accounts[0], chat: true,
      messageId: randomUUID(), body: "Ordinary conversation. What is a tree? Answer briefly in plain text." }, false);
    await dispatch(sources[1], true);
    await settleReports();
  }
  await shutdown();
} finally {
  clearInterval(heartbeat);
  if (worker?.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
  if (meter) await meter.close();
  else {
    firewall.closeAllConnections();
    firewall.close();
  }
  channel?.close();
  save();
}
