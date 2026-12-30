import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { WebSocket } from "ws";

const [, , output, bridge] = process.argv;
const home = process.env.HOME;
const agentId = "11111111-1111-4111-8111-111111111111";
const { nativeId } = await import(pathToFileURL(bridge));
const messageId = nativeId("workspace/input/1");
const evidence = { agentId, messageId, batch: [], wire: [], reply: [], input: [], terminal: [], denied: 0 };
const deny = createServer((request, response) => {
  if (request.method === "POST" && request.url === "/v1/responses") evidence.denied++;
  request.resume();
  response.writeHead(403).end();
});
deny.listen(11435, "127.0.0.1");
await once(deny, "listening");
const start = process.hrtime.bigint();
const worker = fork(resolve("src/server/daemon-worker.ts"), [], {
  execArgv: ["--import", "tsx"], silent: true,
  env: {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
    CODEX_HOME: join(home, ".codex"), PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
    PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
  },
});
worker.stdout.resume();
worker.stderr.resume();
const ready = Promise.withResolvers();
const finished = Promise.withResolvers();
const exit = once(worker, "exit");
const heartbeat = setInterval(() => {
  if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
}, 500);

async function bounded(promise, phase) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(phase + " timeout")), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

worker.on("message", msg => {
  if (msg.type === "paseo:ready") ready.resolve(msg.listen);
  if (["ak:batch", "ak:wire", "ak:reply", "ak:input", "ak:terminal"].includes(msg.type)) {
    evidence[msg.type.slice(3)].push(msg.value);
    if (msg.type === "ak:terminal" || (msg.type === "ak:reply" && msg.value.error)) finished.resolve();
  }
});

let client;
try {
  const listen = await bounded(Promise.race([ready.promise, exit.then(() => null)]), "startup");
  assert.match(listen, /^127\.0\.0\.1:\d+$/);
  client = new DaemonClient({
    url: `ws://${listen}/ws`, clientId: "ak-origin", appVersion: "0.23.1",
    reconnect: { enabled: false }, capabilities: { [CLIENT_CAPS.projectlessWorkspaces]: true },
    webSocketFactory: (url, options) =>
      new WebSocket(url, options?.protocols, { headers: options?.headers }),
  });
  await bounded(client.connect(), "connection");
  const result = await bounded(client.createWorkspace({
    source: { kind: "managed_directory" }, workspaceId: "wks_0123456789abcdef",
    title: "Review", agent: { provider: "codex", agentId }, idempotencyKey: "one",
  }), "workspace");
  assert.equal(result.error, null);
  assert.equal(result.creation.phase, "completed");
  assert.equal(result.creation.agentId, agentId);
  const receipt = await bounded(client.sendMessage(agentId, "Review the patch", {
    activeTurnBehavior: "queue", messageId,
  }), "enqueue");
  evidence.receipt = receipt.messageId;
  await bounded(finished.promise, "offline turn");
  await client.close();
  worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
  assert.deepEqual(await bounded(exit, "shutdown"), [0, null]);
} finally {
  deny.close();
  deny.closeAllConnections();
  clearInterval(heartbeat);
  if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
  evidence.elapsedNs = Number(process.hrtime.bigint() - start);
  evidence.maxRSSKiB = process.resourceUsage().maxRSS;
  writeFileSync(output, JSON.stringify(evidence) + "\n", { flag: "wx" });
}
