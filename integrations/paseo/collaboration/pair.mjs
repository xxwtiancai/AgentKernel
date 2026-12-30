import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { WebSocket } from "ws";
import { startMeter } from "./meter.mjs";
import { startMessages, isHeadProbe, reviewEnvelope } from "./messages.mjs";
import { verifyClaude } from "./claude/receipt.mjs";
import { taskFromSource } from "./grouping/index.mjs";
import { openDispatch } from "./dispatch.mjs";

const [, , out, original] = process.argv;
const inspect = process.argv[4] === "routes";
const arm = process.argv[4];
const operation = process.argv[5] ?? "grouping";
assert.ok(["grouping", "export", "handoff"].includes(operation));
assert.ok(["native", "managed", "routes"].includes(arm));
const home = process.env.HOME;
const model = "qwen3:4b-instruct-2507-q4_K_M";
const task = taskFromSource(readFileSync(original, "utf8"));
const digest = value => createHash("sha256").update(value).digest("hex");
const codex = randomUUID(), claude = randomUUID();
let cKey = randomUUID(), aKey = randomUUID();
const devices = { [codex]: randomUUID(), [claude]: randomUUID() };
const row = { arm, model, operation, phase: "startup", events: [], codex: {}, claude: {}, denied: [], records: [] };
let connected, worker, exited, heartbeat;
let writer, log;
const pluginExit = Promise.withResolvers();
const keys = [];
const reviewed = Promise.withResolvers();
let cDone = Promise.withResolvers(), aDone = Promise.withResolvers();
function launch() {
  connected = Promise.withResolvers();
  worker = fork(resolve("src/server/daemon-worker.ts"), [], {
    silent: true, execArgv: ["--import", "tsx"], detached: true,
    env: {
      PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
      CODEX_HOME: join(home, ".codex"), PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
      PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
      AK_CODEX_AGENT: codex, AK_CLAUDE_AGENT: claude, AK_REVIEW_MODEL: model,
      AK_REVIEW_INSTANCES: JSON.stringify(devices),
      AK_REVIEW_TASK: operation,
    },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  exited = once(worker, "exit");
  heartbeat = setInterval(() => {
    if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
  }, 500);
  worker.on("message", observe);
}
const raw = [];
const frames = [];
const clients = [];
let address, meter, messages, dispatch;
function save() {
  writeFileSync(join(out, inspect ? "routes.json" : "pair.json"), JSON.stringify({ ...row,
    responses: meter?.summary(), messages: messages?.summary() }) + "\n", { mode: 0o600 });
}
function observe(msg) {
  if (msg.type === "witness:writer") writer = msg.writer;
  if (msg.type === "witness:exit") pluginExit.resolve(msg);
  if (msg.type === "paseo:ready") connected.resolve(msg);
  if (!msg.type?.startsWith("ak:")) return;
  row.events.push(msg.type === "ak:claude" ? "claude." + msg.step : msg.type);
  if (msg.type === "ak:claude") {
    frames.push(msg);
    if (log && msg.step === "result" && frames.filter(f => f.step === "result").length === 1) {
      log("t1-result", { output: msg.hash });
    }
    if (msg.step === "violation") row.violation = msg.reason;
    if (msg.step === "spawn") row.launch = { pid: msg.pid, pinned: msg.pinned, empty: msg.emptyTools, strict: msg.strict };
    if (msg.step === "init") row.init = { model: msg.model, version: msg.version, tools: msg.tools, servers: msg.servers };
    if (msg.step === "result" || msg.step === "violation") aDone.resolve(msg);
    if (msg.step === "violation" || frames.filter(f => f.step === "result").length === 3) reviewed.resolve();
  } else {
    raw.push(msg);
    if (msg.type === "ak:terminal" || (msg.type === "ak:reply" && msg.value.error)) cDone.resolve(msg);
  }
  save();
}

async function bounded(promise, label, ms = 30000) {
  row.phase = label;
  save();
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Timed out at " + label)), ms);
    })]);
  } finally { clearTimeout(timer); }
}
async function connect(invite) {
  const { createMemoryDeviceKeyStore, generateDeviceKeypair } = await import("@getpaseo/client");
  const client = new DaemonClient({
    url: "ws://" + address + "/ws", clientId: "pair-" + clients.length, appVersion: "0.23.1",
    deviceKeyStore: keys[clients.length] ??= createMemoryDeviceKeyStore(generateDeviceKeypair()),
    ...(invite && { invite }), reconnect: { enabled: false },
    capabilities: { [CLIENT_CAPS.deviceAuth]: true, [CLIENT_CAPS.evolvableHelloRejection]: true,
      [CLIENT_CAPS.projectlessWorkspaces]: true, [CLIENT_CAPS.ownedSubscriptions]: true },
    webSocketFactory: (url, options) => new WebSocket(url, options?.protocols, { headers: options?.headers }),
  });
  clients.push(client);
  await bounded(client.connect(), "connect");
  return client;
}

function only(type, agent) {
  const items = raw.filter(e => e.type === type && (!agent || e.value?.agent === agent));
  assert.equal(items.length, 1, type);
  return items[0].value;
}

function verifyCodex(usage, prompt = task.implement, key = cKey) {
  assert.ok(usage.ok && usage.requests === 1 && usage.calls[0].hasText && !usage.calls[0].tools.length);
  const isolated = raw.filter(e => e.type === "ak:isolated");
  assert.deepEqual(isolated, [{ type: "ak:isolated", agent: codex, local: true }]);
  const wire = only("ak:wire"), item = only("ak:input"), ack = only("ak:reply");
  const answer = only("ak:answer"), done = only("ak:terminal");
  assert.ok(wire.pid && wire.thread && ack.turn && item.id && answer.id);
  assert.equal(wire.rpc, ack.rpc);
  assert.equal(wire.agent, codex);
  assert.equal(ack.error, false);
  assert.equal(ack.pid, wire.pid);
  assert.equal(item.client, key);
  assert.equal(wire.client, key);
  assert.deepEqual(only("ak:batch", codex).ids, [key]);
  for (const event of [item, answer, done]) {
    assert.equal(event.thread, wire.thread);
    assert.equal(event.turn, ack.turn);
    assert.equal(event.pid, wire.pid);
  }
  assert.equal(done.status, "completed");
  assert.deepEqual(item.content.map(p => digest(p.text)), [digest(prompt)]);
  assert.deepEqual(usage.calls[0].inputHashes, [digest(prompt)]);
  assert.equal(usage.calls[0].outputHash, digest(answer.text));
  row.codex = { pid: wire.pid, session: digest(wire.thread), turn: digest(ack.turn),
    item: digest(item.id), message: digest(key), input: digest(prompt), output: digest(answer.text) };
  return answer.text;
}

async function send(user, agent, messageId, body, done, label) {
  if (!dispatch) {
    const receipt = await bounded(user.sendMessage(agent, body, { activeTurnBehavior: "queue", messageId }),
      "enqueue-" + label);
    assert.equal(receipt.messageId, messageId);
  }
  const frame = await bounded(done.promise, "turn-" + label, 480000);
  assert.equal(row.violation, undefined);
  assert.deepEqual(only("ak:batch", agent).ids, [messageId]);
  return frame;
}

function sender(agent) {
  const calls = raw.filter(m => m.type === "ak:sender" && m.agent === agent);
  assert.equal(calls.length, 1);
  return calls[0];
}

let responsesClosed = false, messagesClosed = false, firewall;
async function inspectRoutes(user, create) {
  const message = "What can go wrong if a slash command shares a batch with an ordinary message?";
  firewall = createServer(async (req, res) => {
    if (isHeadProbe(req.method, req.url, req.headers)) {
      row.probes = (row.probes ?? 0) + 1;
      req.resume();
      res.writeHead(405).end();
      return;
    }
    const url = new URL(req.url, "http://127.0.0.1");
    const route = /^\/[a-z/_-]{1,72}$/.test(url.pathname.replace("v1", "v")) ? url.pathname : digest(url.pathname);
    row.denied.push({ method: req.method, route, beta: url.searchParams.get("beta") === "true",
      otherParams: [...url.searchParams.keys()].filter(k => k !== "beta").length });
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 262144) throw new Error("Oversized control");
        chunks.push(chunk);
      }
      row.envelope = reviewEnvelope(Buffer.concat(chunks), digest(message));
    } catch { row.invalidControl = true; }
    res.writeHead(403).end();
    save();
  });
  firewall.listen(11436, "127.0.0.1");
  await once(firewall, "listening");
  await create("claude", claude, "wks_fedcba9876543210");
  await bounded(user.sendMessage(claude, message, { activeTurnBehavior: "queue", messageId: aKey }), "control-send");
  await bounded(aDone.promise, "denial", 60000);
  assert.equal(row.launch?.pinned, true);
  assert.equal(row.init?.tools, 0);
  assert.equal(row.init?.servers, 0);
  assert.ok(row.denied.some(r => r.route === "/v1/messages" && r.method === "POST"));
  assert.ok(row.violation);
  assert.equal(row.invalidControl, undefined);
  assert.ok(row.envelope);
  assert.equal(frames.some(f => f.step === "result" && f.ok), false);
  assert.ok(row.denied.every(r => r.route === "/v1/messages" && r.method === "POST"));
}
async function authenticatedPair() {
  const { activate } = await import("./prepare.mjs");
  const admin = await connect();
  await admin.patchDaemonConfig({ pluginsEnabled: true });
  const installed = await admin.installDirectoryPlugin(resolve("managed/review"));
  assert.equal(installed.status, "running");
  await admin.setAccessPolicy({ mode: "protected" });
  await activate(admin, "ak-review");
  const { scope } = await admin.invokePluginRpc("ak-review", "review.scope", {});
  assert.match(scope, /^[0-9a-f]{64}$/);
  const invite = await admin.createAccessInvitation({
    targetKind: "new_account", targetLabel: "Pair", targetPermissions: ["workspace.read", "workspace.write"],
  });
  const user = await connect(invite.token);
  const caller = (await user.getAccessStatus()).currentAccount;
  assert.equal(caller.service, false);
  assert.deepEqual([...caller.permissions].sort(), ["workspace.read", "workspace.write"]);
  return { admin, user, scope, owner: caller.id };
}
try {
  launch();
  const endpoint = await bounded(Promise.race([connected.promise, exited.then(() => null)]), "listen");
  address = endpoint.listen;
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const legacy = process.argv[6] === "0.22.4"
    ? await (await import("./legacy/caller.mjs")).openLegacy({ endpoint, home, clients, bounded, row })
    : undefined;
  const { admin, user, scope, owner } = legacy ?? await authenticatedPair();
  row.scope = scope;
  row.host = legacy ? "0.22.4" : "0.23.1";
  row.operator = digest(owner);
  const create = async (provider, agentId, workspaceId) => {
    const workspace = await bounded(admin.createWorkspace({
      source: { kind: "managed_directory" }, workspaceId, title: operation + " " + provider,
      agent: { provider, agentId }, idempotencyKey: "group-" + provider,
    }), "workspace-" + provider, 60000);
    assert.equal(workspace.error, null);
    assert.equal(workspace.creation.agentId, agentId);
  };
  if (arm === "managed" && operation !== "handoff") {
    dispatch = openDispatch({ home, scope, devices, user, owner, legacy, records: row.records });
  }
  if (inspect) await inspectRoutes(user, create);
  else if (operation === "export") {
    const { runExport } = await import("./worktree.mjs");
    await runExport({ home, out, row, create, codex, claude, exchange: turnsFor(user, owner), save });
  } else {
    meter = await startMeter(out, true);
    await create("codex", codex, "wks_0123456789abcdef");
    const implementation = dispatch && await bounded(dispatch.issue("implement", codex, task.implement,
      readFileSync(original)), "submit-implementation");
    if (implementation) cKey = implementation.messageId;
    await send(user, codex, cKey, task.implement, cDone, "codex");
    await meter.close();
    responsesClosed = true;
    const usage = meter.summary();
    row.phase = "verify-codex";
    save();
    const patch = verifyCodex(usage);
    assert.equal(sender(codex).owner, owner);
    if (dispatch) await dispatch.settle(implementation, row.codex, patch, sender(codex));
    if (operation === "handoff") {
      const { runPair } = await import("./handoff/live.mjs");
      const { timeline } = await import("./handoff/timeline.mjs");
      log = timeline(out);
      row.proposal = patch;
      row.fault = process.argv[7] === "crash";
      assert.ok(["control", "crash"].includes(process.argv[7]));
      await create("claude", claude, "wks_fedcba9876543210");
      const invite = await admin.createAccessInvitation({
        targetKind: "new_account", targetLabel: "Peer", targetPermissions: ["workspace.read", "workspace.write"],
      });
      const peer = await connect(invite.token);
      await runPair({ row, out, home, user, peer, claude, instance: devices[claude], frames, raw,
        source: readFileSync(original, "utf8"), usage, reviewed, bounded, save, restart, log,
        monitor: value => { messages = value; messagesClosed = true; } });
    } else {
      row.phase = "interpret-proposal";
      save();
      const review = task.review(patch);
      row.proposal = patch;
      const { envelope } = JSON.parse(readFileSync(join(out, "routes.json"), "utf8"));
      messages = await startMessages(out, { requests: 24 - usage.requests,
        inputTokens: 262144 - usage.inputTokens, outputTokens: 32768 - usage.outputTokens },
        { input: digest(review), envelope });
      await create("claude", claude, "wks_fedcba9876543210");
      const inspection = dispatch && await bounded(dispatch.issue("review", claude, review,
        Buffer.from(patch), ["implement"]), "submit-review");
      if (inspection) aKey = inspection.messageId;
      const reply = await send(user, claude, aKey, review, aDone, "claude");
      await messages.close();
      messagesClosed = true;
      row.phase = "verify-claude";
      save();
      const measured = messages.summary();
      assert.equal(measured.ok, true);
      assert.equal(measured.requests, 1);
      const [call] = measured.calls;
      assert.deepEqual(call.userHashes, [[...envelope.prefix, digest(review)]]);
      assert.deepEqual(call.envelope, envelope);
      const proof = verifyClaude(frames, { agent: claude, client: aKey, input: digest(review), output: call.outputHash });
      assert.equal(digest(proof.assistant), call.messageHash);
      assert.equal(digest(reply.text), call.outputHash);
      assert.notEqual(proof.pid, row.codex.pid);
      row.claude = { pid: proof.pid, session: digest(proof.session), turn: digest(proof.turn),
        item: digest(proof.uuid), assistant: call.messageHash, message: digest(aKey),
        input: digest(review), output: call.outputHash };
      assert.equal(sender(claude).owner, owner);
      if (dispatch) await dispatch.settle(inspection, row.claude, reply.text, sender(claude));
      row.grade = task.grade(patch, reply.text);
      if (row.grade.reviewPassed) row.regression = reply.text;
      else {
        try {
          const test = JSON.parse(reply.text);
          row.invalidReview = {
            keys: Object.keys(test).filter(k => ["sender", "messages", "groups"].includes(k)),
            fields: Object.keys(test).length,
            sender: ["human", "agent"].includes(test.sender) ? test.sender : "other",
            groups: Number.isSafeInteger(test.groups) ? test.groups : null,
            shape: Array.isArray(test.messages) ? test.messages.slice(0, 4).map(value =>
              typeof value === "string" ? { length: value.length, slash: value.trimStart().startsWith("/") } : null) : [],
          };
        } catch { row.invalidReview = { json: false }; }
      }
      row.phase = "grade";
      save();
      assert.equal(row.grade.passed, true);
    }
  }
  for (const client of clients) await client.close();
  worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
  assert.deepEqual(await bounded(exited, "shutdown"), [0, null]);
  if (!inspect) assert.equal(row.violation, undefined);
  row.phase = "complete";
} catch (error) {
  row.failure = { kind: error.name, code: typeof error.code === "string" ? error.code : undefined,
    location: error.stack?.split("\n").find(line => line.includes("pair.mjs:"))?.match(/pair\.mjs:\d+:\d+/)?.[0] };
  console.error("Pair check failed", row.phase, row.failure);
  process.exitCode = 1;
} finally {
  clearInterval(heartbeat);
  dispatch?.close();
  if (firewall) {
    firewall.closeAllConnections();
    firewall.close();
  }
  if (worker.exitCode === null && worker.signalCode === null) process.kill(-worker.pid, "SIGKILL");
  if (meter && !responsesClosed) await meter.close();
  if (messages && !messagesClosed) await messages.close();
  save();
}

function turnsFor(user, owner) {
  const { envelope } = JSON.parse(readFileSync(join(out, "routes.json"), "utf8"));
  const remaining = { requests: 24, inputTokens: 262144, outputTokens: 32768 };
  let claudeProof;
  return async function exchange(name, agent, prompt, artifact, after) {
    const implementation = agent === codex;
    const provider = implementation ? "codex" : "claude";
    const earlier = row.turns.find(turn => turn.provider === provider);
    const previous = earlier && { input: earlier.input, output: earlier.output };
    const input = digest(prompt);
    const dir = join(out, name);
    mkdirSync(dir);
    raw.splice(0, raw.length, ...raw.filter(msg => msg.type === "ak:isolated"));
    frames.length = 0;
    cDone = Promise.withResolvers();
    aDone = Promise.withResolvers();
    const tracker = implementation
      ? await startMeter(dir, true, remaining)
      : await startMessages(dir, remaining, { input, previous, envelope });
    let execution, key, frame, usage;
    try {
      execution = dispatch && await bounded(dispatch.issue(name, agent, prompt, artifact, after ? [after] : []),
        "submit-" + name);
      key = execution?.messageId ?? randomUUID();
      frame = await send(user, agent, key, prompt, implementation ? cDone : aDone, name);
    } finally {
      await tracker.close();
      usage = tracker.summary();
      writeFileSync(join(dir, "usage.json"), JSON.stringify(usage) + "\n");
    }
    row.phase = "verify-" + name;
    save();
    assert.equal(usage.ok, true);
    assert.equal(usage.requests, 1);
    assert.equal(sender(agent).owner, owner);
    assert.deepEqual(sender(agent).ids, [key]);
    assert.equal(digest(sender(agent).body), input);
    for (const field of Object.keys(remaining)) {
      remaining[field] -= usage[field];
      assert.ok(remaining[field] >= 0);
    }
    let answer, proof;
    if (implementation) {
      answer = verifyCodex(usage, prompt, key);
      proof = row.codex;
    } else {
      const [call] = usage.calls;
      assert.deepEqual(call.envelope, envelope);
      assert.deepEqual(call.previous, previous);
      claudeProof = verifyClaude(frames, { agent, client: key, input, output: call.outputHash, previous: claudeProof });
      assert.equal(digest(claudeProof.assistant), call.messageHash);
      assert.equal(digest(frame.text), call.outputHash);
      assert.notEqual(claudeProof.pid, row.codex.pid);
      answer = frame.text;
      proof = { pid: claudeProof.pid, session: digest(claudeProof.session), turn: digest(claudeProof.turn),
        item: digest(claudeProof.uuid), assistant: call.messageHash, message: digest(key), input, output: call.outputHash };
      row.claude = proof;
    }
    if (earlier) {
      assert.equal(proof.session, earlier.session);
      assert.equal(proof.pid, earlier.pid);
      for (const id of ["turn", "message", "item"]) assert.notEqual(proof[id], earlier[id]);
    }
    if (dispatch) await dispatch.settle(execution, proof, answer, sender(agent));
    return { task: name, provider, ...proof, reply: answer };
  };
}

async function restart(native) {
  const before = worker.pid;
  const writing = native?.child.pid ?? writer;
  assert.ok(writing && writing !== before);
  log("kill", { daemon: before, writer: writing });
  if (native) {
    assert.ok(native.child.kill("SIGKILL"));
    assert.deepEqual(await bounded(native.exit, "writer-exit"), [null, "SIGKILL"]);
  } else {
    worker.send({ type: "witness:interrupt", writer: writing });
    assert.deepEqual(await bounded(pluginExit.promise, "plugin-exit"),
      { type: "witness:exit", writer: writing, code: null, signal: "SIGKILL" });
  }
  clearInterval(heartbeat);
  assert.ok(worker.kill("SIGKILL"));
  assert.deepEqual(await bounded(exited, "interrupt"), [null, "SIGKILL"]);
  log("exit", { daemon: before, writer: writing, signal: "SIGKILL" });
  for (const client of clients.splice(0)) await client.close();
  launch();
  const endpoint = await bounded(Promise.race([connected.promise, exited.then(() => null)]), "restart");
  address = endpoint.listen;
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  assert.notEqual(before, worker.pid);
  const admin = await connect();
  assert.equal((await admin.invokePluginRpc("ak-review", "review.scope", {})).scope, row.scope);
  const user = await connect();
  const peer = await connect();
  for (const [device, expected] of [[user, row.operator], [peer, row.peer]]) {
    const account = (await device.getAccessStatus()).currentAccount;
    assert.ok(!account.service && account.permissions.includes("workspace.write"));
    assert.equal(digest(account.id), expected);
  }
  row.interruption = { before, after: worker.pid, signal: "SIGKILL", writer: writing };
  save();
  return { user, peer };
}
