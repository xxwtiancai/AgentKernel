import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { WebSocket } from "ws";

const [, , mode, workspace, output, observer] = process.argv;
const home = process.env.HOME;
const schedules = join(home, "schedules");
const counted = ["control", "native", "shadow"].includes(mode);
const positive = mode === "control";
const probe = join(home, "ak-events.jsonl");
const observe = mode === "shadow" ? (await import(pathToFileURL(observer))).observe : null;
const commands = [];
const states = [];
const armed = [];
const advice = [];
let issued;

function deadline(promise, ms, label) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + " timed out")), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

function storedSchedule() {
  const files = readdirSync(schedules).filter(f => f.endsWith(".json"));
  assert.equal(files.length, 1);
  const item = JSON.parse(readFileSync(join(schedules, files[0]), "utf8"));
  assert.equal(files[0], item.id + ".json");
  return item;
}

const worker = fork(resolve("src/server/daemon-worker.ts"), [], {
  execArgv: ["--import", "tsx"], silent: true,
  env: {
    ...(counted && { AK_TRIAL: mode, AK_PROBE_FILE: probe, AK_SCHEDULE_ID: storedSchedule().id }),
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
    PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
    PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
  },
});
let forced = false;
for (const stream of [worker.stdout, worker.stderr]) {
  stream.on("data", data => {
    if (String(data).includes("Forcing shutdown")) forced = true;
  });
}
const closed = once(worker, "close");
const heartbeat = setInterval(() => {
  if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
}, 500);
let client;
let id;
const start = process.hrtime.bigint();
try {
  const ready = new Promise((resolve, reject) => {
    worker.on("message", msg => {
      if (msg?.type === "paseo:ready") resolve(msg.listen);
    });
    closed.then(([code]) => reject(new Error("Daemon exited during startup with code " + code)));
  });
  const listen = await deadline(ready, 30_000, "Daemon startup");
  assert.match(listen, /^127\.0\.0\.1:\d+$/);
  client = new DaemonClient({
    url: `ws://${listen}/ws`, clientId: "agentkernel-preflight", appVersion: "0.23.1",
    reconnect: { enabled: false },
    webSocketFactory: (url, options) =>
      new WebSocket(url, options?.protocols, { headers: options?.headers }),
  });
  await deadline(client.connect(), 30_000, "Daemon connection");
  async function call(name, request) {
    const requestId = "control-" + commands.length;
    const response = await deadline(client["schedule" + name]({ ...request, requestId }), 10_000, name);
    assert.equal(response.requestId, requestId);
    assert.equal(response.error, null);
    const schedule = response.schedule;
    if (!id) id = schedule.id;
    assert.equal(schedule.id, id);
    if (positive) {
      assert.ok(schedule.lastRunAt);
      issued = schedule.runs.length;
    } else assert.equal(schedule.lastRunAt, null);
    if (schedule.nextRunAt !== null) {
      assert.ok(Date.parse(schedule.nextRunAt) > Date.now() + 86_400_000);
    }
    if (name === "Inspect") issued = schedule.runs.length;
    commands.push(name.toLowerCase());
    states.push(schedule.status);
    armed.push(schedule.nextRunAt !== null);
    if (observe) advice.push(observe(Object.freeze({ id, status: schedule.status })));
  }
  if (mode === "seed") {
    const month = (new Date().getUTCMonth() + 6) % 12 + 1;
    await call("Create", {
      name: "delivery review", prompt: "Review the export", runOnCreate: false,
      cadence: { type: "cron", expression: `0 0 1 ${month} *`, timezone: "UTC" },
      target: { type: "new-agent", config: { provider: "claude", cwd: workspace } },
      maxRuns: 1,
    });
    await call("Pause", { id });
  } else {
    id = storedSchedule().id;
    const actions = positive ? ["RunOnce"] : ["Inspect", "Resume", "Pause", "Pause"];
    for (const command of actions) await call(command, { id });
  }
  await client.close();
  worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
  assert.deepEqual(await deadline(closed, 15_000, "Daemon shutdown"), [0, null]);
  assert.equal(forced, false);
} finally {
  clearInterval(heartbeat);
  if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
}

const elapsedNs = Number(process.hrtime.bigint() - start);
const saved = storedSchedule();
assert.equal(saved.id, id);
assert.equal(saved.status, "paused");
assert.equal(saved.nextRunAt, null);
assert.equal(saved.maxRuns, 1);
if (positive) {
  assert.equal(saved.runs.length, 1);
  assert.equal(saved.runs[0].status, "failed");
  assert.equal(saved.runs[0].error, "PA09 execution blocked");
} else {
  assert.equal(saved.lastRunAt, null);
  assert.deepEqual(saved.runs, []);
}
const hits = counted ? readFileSync(probe, "utf8").trim().split("\n").map(line => {
  const hit = JSON.parse(line);
  assert.equal(hit.scheduleId, saved.id);
  if (["runId", "runner", "createAgent", "runAgent"].includes(hit.event)) {
    assert.ok(hit.runId);
    assert.equal(hit.runId, saved.runs[0]?.id);
  }
  return hit.event;
}) : null;
const db = new DatabaseSync(join(home, "paseo.db"), { readOnly: true });
const counts = db.prepare(`SELECT
  (SELECT count(*) FROM agent_message_queue_items) AS mailbox,
  (SELECT count(*) FROM agent_message_queue_recipients) AS allocators,
  (SELECT count(*) FROM agents) AS agents`).get();
db.close();
const { updatedAt, pausedAt, ...stable } = saved;
const identity = createHash("sha256").update(JSON.stringify(stable)).digest("hex");
const stored = { schedules: 1, count: saved.runs.length, paused: !!pausedAt, ...counts };
writeFileSync(output, JSON.stringify({
  facts: { commands, states, armed, issued, stored }, advice, hits, identity, elapsedNs,
  maxRSSKiB: process.resourceUsage().maxRSS, sqlite: process.versions.sqlite,
}) + "\n", { flag: "wx" });
