import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { WebSocket } from "ws";
import { openStore } from "agentkernel-scheduler/sqlite";
import { openReports } from "./managed/reports.mjs";
import { startMeter } from "./meter.mjs";

const home = process.env.HOME;
const out = process.argv[2];
const model = "qwen3:4b-instruct-2507-q4_K_M";
const agent = randomUUID();
const instance = randomUUID();
const scope = "review";
const host = "@host";
const dbPath = join(home, "operations.sqlite");
const db = new DatabaseSync(dbPath);
const store = openStore(db, scope);
const reports = openReports(db, scope);
const meter = await startMeter();
const result = { model, isolated: false, queued: [], tools: [], settled: [], turns: [], rejected: 0 };
const digest = value => createHash("sha256").update(value).digest("hex");
const worker = fork(resolve("src/server/daemon-worker.ts"), [], {
  execArgv: ["--import", "tsx"], silent: true,
  env: {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
    CODEX_HOME: join(home, ".codex"), PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
    PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
    AK_REVIEW_AGENT: agent, AK_REVIEW_MODEL: model,
  },
});
worker.stdout.resume();
worker.stderr.resume();
const ready = Promise.withResolvers();
const exit = once(worker, "exit");
const heartbeat = setInterval(() => {
  if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
}, 500);
const sources = [];
const calls = [];
const patches = ["elm oak pine | pine elm", "apple lime pear | pear apple"];
let context, account, client, thread, pid, seq = 0;
const caps = { routes: [], lookup: false, dedup: false, cancel: true };
const facts = principal => ({
  mode: "L2", namespace: "paseo", principal, instance: principal === agent ? instance : principal,
  generation: 1, policy: "origin-1", capacity: 2, nowMs: Date.now(), authorized: true,
  targets: { [agent]: { state: "idle", instance, caps } },
});
function apply(actor, fact) {
  return store.apply({ schema: 2, id: String(++seq), scope, actor, fact }, facts(actor));
}
function read(index) {
  return readFileSync(join(home, "review-" + index));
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

function bind(msg) {
  const { params, requestId } = msg;
  const { sender, raw, wire, ack, index, binding, body } = context;
  if (!result.isolated || !sender || !ack || !wire || raw.length !== 1 ||
      sender.body !== body || sender.owner !== account || sender.agent !== agent || msg.agent !== agent ||
      sender.ids.length !== 1 || sender.ids[0] !== binding.messageId || context.bound ||
      wire.client !== binding.messageId || wire.agent !== agent || wire.rpc !== ack.rpc ||
      wire.pid !== ack.pid || ack.error || raw[0].pid !== ack.pid ||
      (thread && thread !== wire.thread) || (pid && pid !== wire.pid)) return false;
  const text = params.arguments?.result;
  if (typeof text !== "string" || text.length > 100 || Object.keys(params.arguments).length !== 1) return false;
  const { attempt, grant } = binding;
  const report = { attempt, grant, result: text, outcome: "succeeded" };
  const source = {
    account, epoch: 1, agent, instance, requestId, threadId: wire.thread, turnId: ack.turn,
    artifact: read(index), submitted: sender.ids,
    inputs: raw.map(item => ({ threadId: item.thread, turnId: item.turn,
      item: { type: "userMessage", id: item.id, clientId: item.client } })),
    tool: { ...params, arguments: report },
  };
  const accepted = reports.bindCodex(source, facts(host));
  if (accepted.outcome !== "bound") return false;
  thread = wire.thread;
  pid = wire.pid;
  context.bound = true;
  calls.push({ caller: accepted.caller, report });
  result.tools.push({ thread: digest(thread), pid, request: requestId, turn: digest(ack.turn),
    message: binding.messageId, call: digest(params.callId), result: digest(text.trim().toLowerCase()),
    artifact: digest(source.artifact) });
  return true;
}

worker.on("message", msg => {
  if (msg.type === "paseo:ready") ready.resolve(msg.listen);
  if (msg.type === "ak:isolated" && msg.agent === agent) result.isolated = true;
  if (!context) return;
  if (msg.type === "ak:sender") context.sender = msg;
  if (msg.type === "ak:wire") context.wire = msg.value;
  if (msg.type === "ak:reply") context.ack = msg.value;
  if (msg.type === "ak:input") context.raw.push(msg.value);
  if (msg.type === "ak:report") {
    let accepted = false;
    try { accepted = bind(msg); } catch { result.bindingError = true; }
    if (!accepted) result.rejected++;
    worker.send({ type: "ak:received", callId: msg.params.callId, requestId: msg.requestId, accepted });
  }
  if (msg.type === "ak:terminal") {
    result.turns.push(msg.value.status);
    context.done.resolve(msg.value);
  }
});

try {
  const listen = await bounded(Promise.race([ready.promise, exit.then(() => null)]), "startup");
  assert.match(listen, /^127\.0\.0\.1:\d+$/);
  client = new DaemonClient({
    url: `ws://${listen}/ws`, clientId: "ak-verified-review", appVersion: "0.23.1",
    reconnect: { enabled: false }, capabilities: { [CLIENT_CAPS.projectlessWorkspaces]: true },
    webSocketFactory: (url, options) => new WebSocket(url, options?.protocols, { headers: options?.headers }),
  });
  await bounded(client.connect(), "connect");
  account = (await bounded(client.getAccessStatus(), "identity")).currentAccount.id;
  assert.ok(account);
  const workspace = await bounded(client.createWorkspace({
    source: { kind: "managed_directory" }, workspaceId: "wks_0123456789abcdef",
    title: "Review", agent: { provider: "codex", agentId: agent }, idempotencyKey: "one",
  }), "workspace");
  assert.equal(workspace.error, null);
  assert.equal(workspace.creation.agentId, agent);
  for (const [index, patch] of patches.entries()) {
    writeFileSync(join(home, "review-" + index), patch, { mode: 0o600, flag: "wx" });
    const body = "Find the word on the left missing on the right of |. Call ak_report once with that word. Data: " + patch;
    const task = "T" + index;
    apply(account, { kind: "submit", to: agent, task, lane: task, input: body, after: [] });
  }
  const starts = apply(host, { kind: "tick" }).actions;
  assert.equal(starts.length, 2);
  for (const [index, action] of starts.entries()) {
    const body = store.read().graph.tasks[index].input;
    const claimed = store.claim(action.id, facts(host));
    assert.equal(claimed.state, "inflight");
    const binding = reports.reserve(action.id, {
      account, source: "project", operation: action.intent.task, epoch: 1, artifact: read(index), body,
    }, facts(host));
    sources.push({ index, body, binding, raw: [], done: Promise.withResolvers() });
  }
  for (context of sources) {
    const { messageId } = context.binding;
    const receipt = await bounded(client.sendMessage(agent, context.body, {
      activeTurnBehavior: "queue", messageId,
    }), "enqueue");
    assert.equal(receipt.messageId, messageId);
    result.queued.push(messageId);
    const terminal = await bounded(context.done.promise, "review", 510000);
    assert.equal(terminal.status, "completed");
    assert.equal(context.raw.length, 1);
    assert.equal(context.bound, true);
    assert.equal(terminal.turn, context.ack.turn);
    assert.equal(terminal.thread, thread);
    assert.equal(terminal.pid, pid);
  }
  assert.equal(calls.length, 2);
  assert.throws(() => reports.report(calls[0].caller, calls[1].report, facts(agent)));
  for (const index of [1, 0]) {
    const { caller, report } = calls[index];
    caller.artifact = read(index);
    const settled = reports.report(caller, report, facts(agent));
    assert.equal(settled.outcome, "applied");
    result.settled.push(settled.next.graph.mail.at(-1).task);
    assert.equal(reports.report(caller, report, facts(agent)).outcome, "duplicate");
    apply(host, { kind: "release", grant: report.grant });
  }
  await client.close();
  worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
  assert.deepEqual(await bounded(exit, "shutdown"), [0, null]);
} finally {
  clearInterval(heartbeat);
  if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
  await meter.close();
  result.usage = meter.summary();
  store.close();
  db.close();
  writeFileSync(join(out, "observed.json"), JSON.stringify(result) + "\n", { flag: "wx" });
}
