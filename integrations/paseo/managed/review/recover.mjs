import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { createMemoryDeviceKeyStore, generateDeviceKeypair } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { WebSocket } from "ws";
import { activate } from "../../../../prepare.mjs";
import { openChannel, reviewFacts } from "./channel.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const out = process.argv[2];
const plugin = "ak-review";
const prompt = "Check the pending document.";
const permissions = ["workspace.read", "workspace.write"];

async function bounded(task, phase) {
  let timer;
  try {
    return await Promise.race([task, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(phase + " timeout")), 30_000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function trial(index) {
  const started = performance.now();
  const home = mkdtempSync(join(process.env.HOME, "queue-"));
  mkdirSync(join(home, ".codex"));
  copyFileSync(join(process.env.HOME, ".codex/config.toml"), join(home, ".codex/config.toml"));
  const directory = join(home, "plugin-data", plugin);
  const agent = randomUUID(), instance = randomUUID();
  const row = { index, saved: false, signal: null, stages: [], denied: [], passed: false };
  const save = () => writeFileSync(join(out, "queue-recovery-" + index + ".json"),
    JSON.stringify({ ...row, elapsedMs: Math.round(performance.now() - started) }) + "\n", { mode: 0o600 });
  const firewall = createServer((req, res) => {
    row.denied.push(req.method === "POST" && req.url === "/v1/responses");
    req.resume();
    res.writeHead(403).end();
  });
  firewall.listen(11435, "127.0.0.1");
  await once(firewall, "listening");
  const clients = [];
  const frames = [];
  let child, heartbeat, exit, channel;
  const saved = Promise.withResolvers(), terminal = Promise.withResolvers(), drained = Promise.withResolvers();

  async function launch(phase) {
    const ready = Promise.withResolvers();
    child = fork(resolve("src/server/daemon-worker.ts"), [], {
      execArgv: ["--import", "tsx"], silent: true, detached: true,
      env: {
        PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
        CODEX_HOME: join(home, ".codex"), PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
        PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
        AK_REVIEW_AGENT: agent, AK_REVIEW_INSTANCE: instance, AK_REVIEW_RECOVERY: phase,
        AK_REVIEW_MODEL: "qwen3:4b-instruct-2507-q4_K_M",
      },
    });
    child.stdout.resume();
    child.stderr.resume();
    exit = once(child, "exit");
    heartbeat = setInterval(() => {
      if (child.connected) child.send({ type: "paseo:supervisor-heartbeat" });
    }, 500);
    child.on("message", msg => {
      if (msg.type === "paseo:ready") ready.resolve(msg.listen);
      if (!msg.type?.startsWith("ak:")) return;
      frames.push({ phase, ...msg });
      row.stages.push([phase, msg.type]);
      if (msg.type === "ak:saved") saved.resolve(msg);
      if (msg.type === "ak:drained") drained.resolve(msg);
      if (msg.type === "ak:terminal") terminal.resolve(msg.value);
      save();
    });
    const listen = await bounded(Promise.race([ready.promise, exit.then(() => null)]), phase);
    assert.match(listen, /^127\.0\.0\.1:\d+$/);
    return listen;
  }

  async function connect(endpoint, invite) {
    const client = new DaemonClient({
      url: "ws://" + endpoint + "/ws", clientId: "queue-" + clients.length, appVersion: "0.23.1",
      deviceKeyStore: createMemoryDeviceKeyStore(generateDeviceKeypair()),
      ...(invite && { invite }), reconnect: { enabled: false },
      capabilities: { [CLIENT_CAPS.deviceAuth]: true, [CLIENT_CAPS.evolvableHelloRejection]: true,
        [CLIENT_CAPS.projectlessWorkspaces]: true, [CLIENT_CAPS.ownedSubscriptions]: true },
      webSocketFactory: (url, options) => new WebSocket(url, options?.protocols, { headers: options?.headers }),
    });
    clients.push(client);
    await bounded(client.connect(), "device");
    return client;
  }

  try {
    const endpoint = await launch("save");
    const admin = await connect(endpoint);
    await admin.patchDaemonConfig({ pluginsEnabled: true });
    assert.equal((await admin.installDirectoryPlugin(resolve("managed/review"))).status, "running");
    await admin.setAccessPolicy({ mode: "protected" });
    await activate(admin, plugin);
    const { scope } = await admin.invokePluginRpc(plugin, "review.scope", {});
    const invite = await admin.createAccessInvitation({
      targetKind: "new_account", targetLabel: "Operator", targetPermissions: permissions,
    });
    const user = await connect(endpoint, invite.token);
    const account = (await user.getAccessStatus()).currentAccount;
    assert.equal(account.service, false);
    assert.notEqual(account.id, (await admin.getAccessStatus()).currentAccount.id);
    const workspace = await admin.createWorkspace({
      source: { kind: "managed_directory" }, workspaceId: "wks_0123456789abcdef",
      title: "Before dispatch", agent: { provider: "codex", agentId: agent }, idempotencyKey: "review",
    });
    assert.equal(workspace.error, null);
    assert.equal(workspace.creation.agentId, agent);
    channel = openChannel(directory, scope);
    function apply(actor, id, fact) {
      return channel.store.apply({ schema: 2, scope, actor, id, fact }, reviewFacts(actor, agent, instance));
    }
    const submit = apply(account.id, "submit", {
      kind: "submit", task: "review", lane: "review", to: agent, input: prompt, after: [],
    });
    assert.equal(submit.outcome, "applied");
    const [action] = apply("@host", "tick", { kind: "tick" }).actions;
    const bytes = Buffer.from("pending document");
    const { messageId } = channel.prepare(action.id, account.id, bytes);
    writeFileSync(join(directory, messageId), bytes, { flag: "wx", mode: 0o600 });
    row.message = messageId;
    const request = user.invokePluginRpc(plugin, "review.control", { op: "dispatch", action: action.id });
    // A broken socket is expected only after the host has durably saved the accepted item.
    const acknowledged = request.then(() => null, error => error);
    const admission = await bounded(Promise.race([saved.promise, acknowledged]), "committed queue");
    if (admission instanceof Error) throw admission;
    assert.deepEqual(admission, { type: "ak:saved", id: messageId, state: "queued",
      rows: [{ id: messageId, owner: account.id, state: "queued" }] });
    row.saved = true;
    assert.deepEqual(row.denied, []);
    assert.equal(channel.store.read().graph.pending[0].state, "ready");
    clearInterval(heartbeat);
    process.kill(-child.pid, "SIGKILL");
    assert.deepEqual(await bounded(exit, "kill"), [null, "SIGKILL"]);
    row.signal = "SIGKILL";
    for (const socket of clients) await socket.close();
    channel.close();
    channel = openChannel(directory, scope);
    assert.equal(channel.store.read().graph.pending[0].state, "ready");
    save();

    // Do not connect, resubmit, or set a scope. The daemon must restore the original item alone.
    await launch("restore");
    const [stop, removal] = await bounded(Promise.all([terminal.promise, drained.promise]), "queue replay");
    assert.deepEqual(removal, { type: "ak:drained", ids: [messageId], remaining: [] });
    child.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
    assert.deepEqual(await bounded(exit, "shutdown"), [0, null]);
    function frame(type) {
      const matches = frames.filter(f => f.type === type);
      assert.equal(matches.length, 1, type);
      assert.equal(matches[0].phase, "restore");
      return matches[0];
    }
    const sender = frame("ak:sender");
    assert.equal(sender.owner, account.id);
    assert.equal(sender.agent, agent);
    assert.deepEqual(sender.ids, [messageId]);
    assert.equal(sender.body, prompt);
    const isolated = frames.filter(f => f.type === "ak:isolated" && f.phase === "restore");
    assert.equal(isolated.length, 1);
    assert.equal(isolated[0].local, true);
    assert.equal(isolated[0].agent, agent);
    const wire = frame("ak:wire").value, reply = frame("ak:reply").value, input = frame("ak:input").value;
    assert.equal(wire.agent, agent);
    assert.equal(wire.client, messageId);
    assert.equal(wire.pid, reply.pid);
    assert.equal(wire.rpc, reply.rpc);
    assert.equal(reply.error, false);
    assert.equal(input.client, messageId);
    assert.equal(input.thread, wire.thread);
    assert.equal(input.turn, reply.turn);
    assert.equal(input.pid, wire.pid);
    assert.deepEqual(input.content.map(part => part.text), [prompt]);
    assert.deepEqual(frame("ak:terminal").value, { pid: wire.pid, thread: wire.thread, turn: reply.turn, status: "failed" });
    assert.equal(stop.status, "failed");
    frame("ak:drained");
    assert.deepEqual(row.denied, [true]);
    assert.equal(channel.store.read().graph.pending.find(a => a.id === action.id)?.state, "inflight");
    row.recoveredOwner = true;
    row.queueRemaining = removal.remaining.length;
    row.providerInputs = frames.filter(f => f.type === "ak:input").length;
    row.passed = true;
  } finally {
    clearInterval(heartbeat);
    if (child?.exitCode === null && child.signalCode === null) process.kill(-child.pid, "SIGKILL");
    channel?.close();
    firewall.closeAllConnections();
    await new Promise(resolve => firewall.close(resolve));
    save();
  }
}

for (let index = 1; index <= 3; index++) await trial(index);
