import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createMemoryDeviceKeyStore, generateDeviceKeypair } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { WebSocket } from "ws";

const [, , mode, pluginDirectory, cwd, dest] = process.argv;
assert.ok(["original", "disabled", "shadow", "managed", "switch"].includes(mode));
assert.equal(process.env.GITHUB_ACTIONS, "true");
const instrumented = mode === "switch";
const plugin = "ak-local-alerts";
const rights = ["workspace.read", "workspace.write", "automation.manage"];
const clients = [];
const row = { mode, steps: [], policies: [], switches: [], schedules: [], denied: 0 };
const home = process.env.HOME;
let phase = "launch";
const worker = fork(resolve("src/server/daemon-worker.ts"), [], {
  execArgv: ["--import", "tsx"], silent: true,
  env: {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
    PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
    PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
    ...(mode !== "original" && {
      AGENTKERNEL_PASEO_NOTIFY_PLUGIN: plugin,
      AGENTKERNEL_PASEO_NOTIFY_MODE: ["shadow", "managed"].includes(mode) ? mode : "native",
    }),
  },
});
worker.stdout.resume();
worker.stderr.resume();
const exit = once(worker, "exit");
const heartbeat = setInterval(() => {
  if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
}, 500);
const ready = Promise.withResolvers();
const paused = Promise.withResolvers();
const controls = new Map();
let sequence = 0;
worker.on("message", msg => {
  if (msg.type === "paseo:ready") ready.resolve(msg.listen);
  if (msg.type === "ak:policy" && phase !== "burst") row.policies.push(msg.path);
  if (msg.type === "ak:held") paused.resolve(msg.notificationId);
  if (msg.type === "ak:control") controls.get(msg.id)?.resolve(msg.result);
});

async function bounded(promise, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Timed out at " + label)), 30_000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function command(op, expected) {
  if (!instrumented) return;
  const barrier = Promise.withResolvers();
  const id = ++sequence;
  controls.set(id, barrier);
  worker.send({ type: "ak:control", id, op, expected });
  const result = await bounded(barrier.promise, op);
  if (expected !== undefined) row.switches.push(result);
  controls.delete(id);
}

async function device(address, invite) {
  const client = new DaemonClient({
    url: "ws://" + address + "/ws", clientId: "alerts-" + clients.length, appVersion: "0.23.1",
    deviceKeyStore: createMemoryDeviceKeyStore(generateDeviceKeypair()),
    ...(invite && { invite }), reconnect: { enabled: false },
    capabilities: { [CLIENT_CAPS.deviceAuth]: true, [CLIENT_CAPS.evolvableHelloRejection]: true,
      [CLIENT_CAPS.ownedSubscriptions]: true },
    webSocketFactory: (url, options) => new WebSocket(url, options?.protocols, { headers: options?.headers }),
  });
  clients.push(client);
  await bounded(client.connect(), "connect");
  assert.equal(client.getLastServerInfoMessage().features.pluginNotifications, true);
  return client;
}

const files = [0, 1, 2].map(i => dest + ".device-" + i + ".jsonl");
async function listen(client, i) {
  const feed = client.observeEvents(["plugin.notification"], { notifications: i !== 2 });
  feed.subscribe({
    snapshot() {},
    update(message) {
      if (message.type !== "plugin.notification") return;
      const { pluginId, notificationId, title, body, shouldNotify } = message.payload;
      assert.equal(pluginId, plugin);
      assert.equal(title, "Build update");
      assert.equal(body, "Review the build summary.");
      appendFileSync(files[i], JSON.stringify({ id: notificationId, notify: shouldNotify }) + "\n",
        { mode: 0o600, flush: true });
    },
  });
  await bounded(feed.ready, "event subscription");
}

async function exercise() {
  const address = await bounded(Promise.race([ready.promise, exit.then(() => null)]), "start");
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  phase = "account setup";
  const admin = await device(address);
  await admin.patchDaemonConfig({ pluginsEnabled: true });
  assert.equal((await admin.installDirectoryPlugin(pluginDirectory)).status, "running");
  await admin.setAccessPolicy({ mode: "protected" });
  const joinAccount = async input => device(address, (await admin.createAccessInvitation(input)).token);
  const operator = await joinAccount({ targetKind: "new_account", targetLabel: "Local writer", targetPermissions: rights });
  const actor = async client => (await client.getAccessStatus()).currentAccount;
  const accountId = (await actor(operator)).id;
  const peer = await joinAccount({ targetKind: "existing_account", targetAccountId: accountId });
  const viewer = await joinAccount({ targetKind: "new_account", targetLabel: "Read only", targetPermissions: ["workspace.read"] });
  row.sameOperator = (await actor(peer)).id === accountId;
  row.distinctObserver = (await actor(viewer)).id !== accountId;
  const devices = [operator, peer, viewer];
  await Promise.all(devices.map(listen));
  const barrier = () => Promise.all(devices.map(actor));
  const notify = (client, key) => bounded(client.invokePluginRpc(plugin, "announce", { key }), key);
  const send = async (name, key, client = operator) => {
    const reply = await notify(client, key);
    row.steps.push({ name, ...reply });
    return reply;
  };
  const attend = async (newest, focus = false) => {
    const now = Date.now();
    for (const [index, client] of devices.entries()) {
      client.sendHeartbeat({ deviceType: index === 1 ? "mobile" : "web",
        focusedAgentId: focus && index === 0 ? "build-helper" : "other",
        lastActivityAt: new Date(now - (index === newest ? 1000 : 10000)).toISOString(),
        appVisible: true });
    }
    await bounded(barrier(), "heartbeat readback");
  };
  phase = "native schedule";
  const month = (new Date().getUTCMonth() + 6) % 12 + 1;
  const created = await operator.scheduleCreate({
    name: "Review build", prompt: "Inspect changes", runOnCreate: false, maxRuns: 1,
    cadence: { type: "cron", expression: "0 0 1 " + month + " *", timezone: "UTC" },
    target: { type: "new-agent", config: { provider: "claude", cwd } },
  });
  assert.equal(created.error, null);
  assert.ok(Date.parse(created.schedule.nextRunAt) > Date.now() + 86400000);
  const id = created.schedule.id;
  const readSchedule = async () => {
    const reply = await operator.scheduleInspect({ id });
    assert.equal(reply.error, null);
    assert.equal(reply.schedule.id, id);
    assert.deepEqual(reply.schedule.runs, []);
    row.schedules.push(reply.schedule.status);
  };
  await readSchedule();
  phase = "delivery";
  await attend(1);
  await assert.rejects(notify(viewer, "restricted"), { code: "access_denied" });
  row.denied++;
  await Promise.all([send("newest", "ready"), operator.schedulePause({ id })]);
  await send("duplicate", "ready", peer);
  await command("shadow", 0);
  await attend(1, true);
  await send("focus", "watched");
  await command("managed", 1);
  await attend(0);
  await send("retry", "watched");
  phase = "receipt";
  await attend(1);
  await command("pause");
  let complete = false;
  const inFlight = send("transfer", "started").then(() => { complete = true; });
  if (instrumented) {
    row.held = await bounded(Promise.race([paused.promise, inFlight.then(() => null)]), "hold receipt");
    await command("native", 1);
    await command("native", 2);
    row.pendingDuringSwitch = !complete;
    await command("resume");
  }
  await inFlight;
  await send("duplicate-transfer", "started", peer);
  phase = "revocation";
  await admin.updateAccessAccount({ accountId, permissions: ["workspace.read"] });
  await assert.rejects(notify(operator, "after"), { code: "access_denied" });
  row.denied++;
  await admin.updateAccessAccount({ accountId, permissions: rights });
  await attend(0);
  await send("restored", "after");
  await readSchedule();
  phase = "burst";
  const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => notify(operator, "burst-" + i)));
  assert.ok(burst.every(reply => ["sent", "rate_limited"].includes(reply.status)));
  row.throttled = burst.filter(reply => reply.status === "rate_limited").length;
  row.admitted = burst.length - row.throttled;
  row.burst = burst.filter(reply => reply.status === "sent").map(reply => reply.notificationId);
  await bounded(barrier(), "final feeds");
  for (const client of clients.reverse()) await client.close();
  worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
  assert.deepEqual(await bounded(exit, "shutdown"), [0, null]);
  row.devices = files.map(file => readFileSync(file, "utf8").trimEnd().split("\n").map(line => JSON.parse(line)));
  row.complete = true;
}

try {
  await exercise();
} catch (error) {
  row.failure = { phase, kind: error.name, code: error.code,
    location: error.stack?.match(/live\.mjs:\d+:\d+/)?.[0] };
  console.error("Notification trial failed", row.failure);
  process.exitCode = 1;
} finally {
  clearInterval(heartbeat);
  if (worker.exitCode === null && !worker.signalCode) worker.kill("SIGKILL");
  writeFileSync(dest, JSON.stringify(row) + "\n", { mode: 0o600 });
}
