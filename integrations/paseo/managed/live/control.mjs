import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createMemoryDeviceKeyStore, generateDeviceKeypair } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { settingsRpc } from "@getpaseo/plugin";
import { WebSocket } from "ws";
import { activate } from "./prepare.mjs";

const [, , plugin, replacement, cwd, file] = process.argv;
const home = process.env.HOME;
const pluginId = "ak-schedule";
const permissions = ["workspace.read", "automation.manage"];
const keys = [0, 1].map(() => createMemoryDeviceKeyStore(generateDeviceKeypair()));
const trace = join(home, "pause.jsonl");
const start = performance.now();
let endpoint;
let worker;
let heartbeat;
let clients = [];

async function within(promise, label) {
  let timeout;
  const limit = new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error(label + " timed out")), 30_000);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timeout));
}

async function launch() {
  worker = fork(resolve("src/server/daemon-worker.ts"), [], {
    execArgv: ["--import", "tsx"], silent: true,
    env: {
      PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
      PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
      PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0", AK_PAUSE_LOG: trace,
    },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  heartbeat = setInterval(() => {
    if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
  }, 500);
  endpoint = await within(new Promise((resolve, reject) => {
    worker.on("message", data => {
      if (data?.type === "paseo:ready") resolve(data.listen);
    });
    worker.once("exit", code => reject(new Error("Daemon stopped with " + code)));
  }), "startup");
  assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
}

async function connect(index, invite) {
  const client = new DaemonClient({
    url: `ws://${endpoint}/ws`, clientId: "ak_device_" + index, appVersion: "0.23.1",
    deviceKeyStore: keys[index], reconnect: { enabled: false }, ...(invite && { invite }),
    capabilities: { [CLIENT_CAPS.deviceAuth]: true, [CLIENT_CAPS.evolvableHelloRejection]: true },
    webSocketFactory: (url, options) =>
      new WebSocket(url, options?.protocols, { headers: options?.headers }),
  });
  clients.push(client);
  await within(client.connect(), "connection");
  return client;
}

async function shutdown() {
  try {
    for (const c of clients) await c.close();
    clients = [];
    const closed = once(worker, "close");
    worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
    assert.deepEqual(await within(closed, "shutdown"), [0, null]);
  } finally {
    clearInterval(heartbeat);
    if (worker?.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
    worker = undefined;
  }
}

function command(client, input) {
  return within(client.invokePluginRpc(pluginId, "schedule.control", input), input.op);
}

async function schedule(client, id) {
  const response = await client.scheduleInspect({ id });
  assert.equal(response.error, null);
  assert.equal(response.schedule.id, id);
  assert.equal(response.schedule.runs.length, 0);
  return response.schedule.status;
}

async function observe() {
  await launch();
  let admin = await connect(0);
  await admin.patchDaemonConfig({ pluginsEnabled: true });
  assert.equal((await admin.installDirectoryPlugin(plugin)).status, "running");
  await admin.setAccessPolicy({ mode: "protected" });
  const firstInstallation = await activate(admin, pluginId);
  const invite = await admin.createAccessInvitation({
    targetKind: "new_account", targetLabel: "Operator", targetPermissions: permissions,
  });
  let user = await connect(1, invite.token);
  const accountId = (await user.getAccessStatus()).currentAccount.id;
  assert.notEqual((await admin.getAccessStatus()).currentAccount.id, accountId);
  const month = (new Date().getUTCMonth() + 6) % 12 + 1;
  async function create() {
    const response = await user.scheduleCreate({
      name: "Export review", prompt: "Check file", runOnCreate: false, maxRuns: 1,
      cadence: { type: "cron", expression: `0 0 1 ${month} *`, timezone: "UTC" },
      target: { type: "new-agent", config: { provider: "claude", cwd } },
    });
    assert.equal(response.error, null);
    assert.ok(Date.parse(response.schedule.nextRunAt) > Date.now() + 86_400_000);
    return response.schedule.id;
  }

  const a = await create();
  const b = await create();
  assert.notEqual(a, b);
  const native = [await schedule(user, a)];
  await user.schedulePause({ id: a });
  native.push(await schedule(user, a));
  await user.scheduleResume({ id: a });
  native.push(await schedule(user, a));
  const managed = [await schedule(user, b)];
  const input = { op: "submit", key: "dispatch-1", scheduleId: b };
  const first = await command(user, input);
  assert.equal(first.status, "ready");
  const key = { task: first.task, key: input.key };
  const duplicate = await command(user, input);
  assert.equal(duplicate.task, first.task);
  assert.equal(duplicate.revision, first.revision);
  const conflict = await command(user, { ...input, scheduleId: a });
  assert.equal(conflict.revision, first.revision);
  const submissions = [first.decision, duplicate.decision, conflict.decision];
  const recovered = [];
  await user.close();
  clients.pop();
  user = await connect(1);
  assert.equal((await user.getAccessStatus()).currentAccount.id, accountId);
  const inspect = () => command(user, { op: "inspect", ...key });
  recovered.push((await inspect()).status);
  await admin.reloadPlugin(pluginId);
  recovered.push((await inspect()).status);
  await shutdown();
  await launch();
  admin = await connect(0);
  user = await connect(1);
  assert.equal((await user.getAccessStatus()).currentAccount.id, accountId);
  recovered.push((await inspect()).status);

  const watch = user.observePluginRpc(pluginId, "schedule.watch", key);
  const closed = new Promise(resolve => watch.subscribe({
    snapshot: () => undefined,
    update(event) {
      if (event.type === "plugin.rpc.closed") resolve(event.payload);
    },
  }));
  await within(watch.ready, "subscription");
  await admin.updateAccessAccount({ accountId, permissions: ["workspace.read"] });
  const payload = await within(closed, "revocation");
  assert.match(payload.error, /no longer authorized/i);
  const denied = [];
  await assert.rejects(user.schedulePause({ id: b }), { code: "access_denied" });
  denied.push("native");
  const execute = () => command(user, { op: "execute", ...key });
  await assert.rejects(execute(), { code: "access_denied" });
  denied.push("plugin");
  assert.equal(await schedule(admin, b), "active");
  await admin.updateAccessAccount({ accountId, permissions });
  await assert.rejects(command(admin, { op: "inspect", ...key }), /Unrecognized operation/);
  denied.push("other-account");
  const pause = await execute();
  assert.equal(pause.decision, "executed");
  managed.push(await schedule(user, b));
  const replay = await execute();
  assert.equal(replay.revision, pause.revision);
  await user.scheduleResume({ id: b });
  managed.push(await schedule(user, b));

  const stop = await command(user, { ...input, key: "stop" });
  const cancelled = { key: "stop", task: stop.task };
  const result = await command(user, { op: "stop", ...cancelled });
  assert.equal((await command(user, { op: "execute", ...cancelled })).status, "cancelled");
  assert.equal(await schedule(user, b), "active");
  const pending = await command(user, { ...input, key: "park" });
  const old = { op: "execute", key: "park", task: pending.task };
  await admin.disablePlugin(pluginId);
  await assert.rejects(command(user, old));
  denied.push("disabled");
  await admin.enablePlugin(pluginId);
  assert.equal((await command(user, { ...old, op: "inspect" })).status, "ready");
  await admin.removePlugin(pluginId);
  assert.equal((await admin.installDirectoryPlugin(plugin)).status, "running");
  await assert.rejects(command(user, old), /Inactive installation/);
  denied.push("inactive");
  await assert.rejects(activate(user, pluginId), { code: "access_denied" });
  denied.push("operator-activation");
  const settings = settingsRpc("installation");
  const replayed = await admin.invokePluginRpc(pluginId, settings.write.name,
    { revision: "missing", values: firstInstallation });
  assert.equal(replayed.status, "invalid");
  denied.push("restored-generation");
  const secondInstallation = await activate(admin, pluginId);
  assert.notEqual(secondInstallation.id, firstInstallation.id);
  await assert.rejects(command(user, old), /Unrecognized operation/);
  denied.push("same-directory");
  const fresh = await command(user, { ...input, key: "park" });
  assert.notEqual(fresh.task, old.task);
  assert.equal(fresh.decision, "applied");
  assert.equal(fresh.status, "ready");
  await admin.reloadPlugin(pluginId);
  assert.equal((await command(user, { ...old, op: "inspect", task: fresh.task })).status, "ready");
  await assert.rejects(command(user, old), /Unrecognized operation/);
  await admin.removePlugin(pluginId);
  assert.equal((await admin.installDirectoryPlugin(replacement)).status, "running");
  const thirdInstallation = await activate(admin, pluginId);
  assert.equal(new Set([firstInstallation.id, secondInstallation.id, thirdInstallation.id]).size, 3);
  await assert.rejects(command(user, old), /Unrecognized operation/);
  await assert.rejects(command(user, { ...old, task: fresh.task }), /Unrecognized operation/);
  denied.push("previous-installation");
  assert.equal(await schedule(user, b), "active");
  await shutdown();

  const writes = readFileSync(trace, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(writes, [a, b]);
  const db = new DatabaseSync(join(home, "plugin-data", pluginId, "delegations.sqlite"), { readOnly: true });
  const states = db.prepare("SELECT data FROM agentkernel_v2").all().map(row => JSON.parse(row.data).domain.graph);
  db.close();
  for (const task of [old.task, fresh.task]) {
    const preserved = states.find(s => s.tasks[0].id === task);
    assert.equal(preserved.tasks[0].status, "ready");
    assert.deepEqual(preserved.attempts, []);
  }
  const stored = states.map(state => {
    assert.equal(state.tasks.length, 1);
    assert.equal(state.tasks[0].owner, accountId);
    assert.equal(state.tasks[0].input, b);
    return state.tasks[0].status;
  }).sort();
  const issued = [a, b].reduce((n, id) => {
    const schedule = JSON.parse(readFileSync(join(home, "schedules", id + ".json"), "utf8"));
    assert.equal(schedule.status, "active");
    return n + schedule.runs.length;
  }, 0);
  return { native, managed, issued, callerMatches: first.owner === accountId,
    submissions, recovered, terminal: [pause.status, replay.status, result.status],
    denied, subscriptionClosed: true, nativeWrites: writes.filter(id => id === a).length,
    managedWrites: writes.filter(id => id === b).length, stored };
}

try {
  const observed = await observe();
  writeFileSync(file, JSON.stringify({ observed, elapsedMs: performance.now() - start,
    maxRSSKiB: process.resourceUsage().maxRSS }) + "\n", { flag: "wx" });
} finally {
  if (worker) await shutdown();
}
