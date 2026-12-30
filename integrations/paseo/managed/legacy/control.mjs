import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { WebSocket } from "ws";
import { openOwnerBridge } from "./owner.mjs";

const [, , directory, privateDir, workspace, output] = process.argv;
const home = process.env.HOME;
const log = join(privateDir, "pauses.jsonl");
const path = join(privateDir, "owner.sqlite");
const pluginId = "ak-legacy";
const start = performance.now();
const refused = [];
let worker, heartbeat, endpoint;
let clients = [];

async function bounded(operation) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Daemon operation timed out")), 30_000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function launch() {
  worker = fork(resolve("src/server/daemon-worker.ts"), [], {
    execArgv: ["--import", "tsx"], silent: true,
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
      PASEO_RELAY_ENABLED: "false", PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
      PASEO_LISTEN: "127.0.0.1:0", AK_PAUSE_LOG: log },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  heartbeat = setInterval(() => {
    if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
  }, 500);
  endpoint = await bounded(new Promise((resolve, reject) => {
    worker.on("message", message => {
      if (message?.type === "paseo:ready") resolve(message);
    });
    worker.once("exit", code => reject(new Error("Daemon exited during startup: " + code)));
  }));
  assert.match(endpoint.listen, /^127\.0\.0\.1:\d+$/);
  const listener = lstatSync(endpoint.ownerEndpoint);
  assert.ok(listener.isSocket());
  assert.equal(listener.uid, process.getuid());
  assert.equal(listener.mode & 0o777, 0o600);
}

async function shutdown() {
  try {
    for (const client of clients) await bounded(client.close());
    clients = [];
    const closed = once(worker, "close");
    worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
    assert.deepEqual(await bounded(closed), [0, null]);
  } finally {
    clearInterval(heartbeat);
    if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
    worker = undefined;
  }
}

async function connect(mode) {
  const client = new DaemonClient({
    url: `ws://${endpoint.listen}/ws`, appVersion: "0.22.4", reconnect: { enabled: false },
    clientId: mode === "restricted" ? "restricted" : "owner-control",
    ...(mode === "restricted" && { sessionPermissions: ["access.manage"] }),
    webSocketFactory: (url, options) => new WebSocket(
      mode === "loopback" ? url : `ws+unix://${endpoint.ownerEndpoint}:/ws`,
      options?.protocols, { headers: { ...options?.headers, host: endpoint.listen } }),
  });
  clients.push(client);
  await bounded(client.connect());
  return client;
}

async function create(client) {
  const month = (new Date().getUTCMonth() + 6) % 12 + 1;
  const result = await client.scheduleCreate({
    name: "Export review", prompt: "Review", runOnCreate: false, maxRuns: 1,
    cadence: { type: "cron", expression: `0 0 1 ${month} *`, timezone: "UTC" },
    target: { type: "new-agent", config: { provider: "codex", cwd: workspace } },
  });
  assert.equal(result.error, null);
  assert.ok(Date.parse(result.schedule.nextRunAt) > Date.now() + 86_400_000);
  return result.schedule.id;
}

async function state(client, id) {
  const result = await client.scheduleInspect({ id });
  assert.equal(result.error, null);
  assert.equal(result.schedule.id, id);
  assert.deepEqual(result.schedule.runs, []);
  return result.schedule.status;
}

async function run() {
  await launch();
  let owner = await connect("owner");
  const { serverId } = endpoint;
  const config = { serverId, installation: "old-host-1", path };
  await owner.patchDaemonConfig({ pluginsEnabled: true });
  assert.equal((await owner.installDirectoryPlugin(directory)).status, "running");
  const { sessions } = await owner.listConnectedClients({ includeInternal: true });
  const live = sessions.find(s => s.isCurrentSession);
  const serviceOwner = sessions.some(s => s.deviceKey === "client:owner:plugin:" + pluginId &&
    s.authMethod === "plugin" && s.permissions.includes("automation.manage") && !s.isCurrentSession);
  const plugin = await owner.invokePluginRpc(pluginId, "schedule.control", { op: "inspect" });
  const a = await create(owner);
  const b = await create(owner);
  assert.notEqual(a, b);
  const native = [await state(owner, a)];
  const bridge = [await state(owner, b)];
  const request = { op: "pause", id: b };
  await assert.rejects(owner.invokePluginRpc(pluginId, "schedule.control", request), /Missing trusted caller or storage/);
  refused.push("plugin");
  await assert.rejects(owner.invokePluginRpc(pluginId, "schedule.control", {
    ...request, account: { id: "owner" }, origin: { sessionId: live.sessionId },
  }));
  refused.push("payload");
  const plain = await connect("loopback");
  await assert.rejects(openOwnerBridge(plain, config), /Verified local owner required/);
  refused.push("loopback");
  const restricted = await connect("restricted");
  await assert.rejects(restricted.schedulePause({ id: b }), { code: "access_denied" });
  refused.push("native-ceiling");
  await assert.rejects(openOwnerBridge(restricted, config), /Verified local owner required/);
  refused.push("bridge-ceiling");
  await assert.rejects(openOwnerBridge(owner, { ...config, serverId: "other" }), /Verified local owner required/);
  refused.push("host");
  assert.deepEqual(readdirSync(privateDir), []);
  assert.equal((await owner.schedulePause({ id: a })).error, null);
  native.push(await state(owner, a));
  const first = await openOwnerBridge(owner, config);
  const handle = await first.pause("operation", b);
  assert.equal(handle.state, "paused");
  bridge.push(await state(owner, b));
  first.close();
  await shutdown();

  await launch();
  assert.equal(endpoint.serverId, serverId);
  owner = await connect("owner");
  const next = await openOwnerBridge(owner, config);
  const replay = await next.pause("operation", b);
  await assert.rejects(next.pause("operation", a), { code: "conflict" });
  refused.push("conflict");
  assert.equal(replay.state, "paused");
  bridge.push(await state(owner, b));
  next.close();
  await shutdown();

  const db = new DatabaseSync(path, { readOnly: true });
  const rows = db.prepare("SELECT data FROM agentkernel_v2").all();
  db.close();
  const tasks = rows.flatMap(row => JSON.parse(row.data).domain.graph.tasks.map(task => task.status));
  const pauseCalls = readFileSync(log, "utf8").trim().split("\n").map(line => {
    const id = JSON.parse(line);
    return id === a ? "native" : id === b ? "bridge" : "unexpected";
  });
  const schedules = readdirSync(join(home, "schedules")).filter(file => file.endsWith(".json"));
  const runs = schedules.reduce((n, file) => {
    const row = JSON.parse(readFileSync(join(home, "schedules", file), "utf8"));
    assert.ok([a, b].includes(row.id));
    assert.equal(row.status, "paused");
    return n + row.runs.length;
  }, 0);
  return { plugin, serviceOwner, ownerTransport: live.transport, ownerMethod: live.authMethod,
    refused, native, bridge, sameHandle: replay.task === handle.task, pauseCalls, schedules: schedules.length, runs, tasks };
}

try {
  const observed = await run();
  writeFileSync(output, JSON.stringify({ observed, elapsedMs: performance.now() - start,
    maxRSSKiB: process.resourceUsage().maxRSS }) + "\n", { flag: "wx" });
} finally {
  if (worker) await shutdown();
}
