import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";

if (!process.env.CI || !process.env.HOME) throw new Error("Use the isolated Actions job");
const home = join(process.env.HOME, "paseo");
mkdirSync(home, { recursive: true, mode: 0o700 });
Object.assign(process.env, {
  PASEO_HOME: home, PASEO_LISTEN: "127.0.0.1:6767", PASEO_RELAY_ENABLED: "false",
  PASEO_WEB_UI_ENABLED: "false", PASEO_VOICE_MODE_ENABLED: "false", PASEO_DICTATION_ENABLED: "false",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1",
});
for (const name of ["paseo", "codex", "claude"]) {
  console.log(name, execFileSync(name, ["--version"], { encoding: "utf8", timeout: 30000 }).trim());
}
writeFileSync(join(home, "config.json"), JSON.stringify({
  version: 1, pluginsEnabled: true,
  plugins: { "ak-review": { source: "directory", path: resolve("experiment/plugin"), enabled: true, required: true } },
  daemon: { listen: process.env.PASEO_LISTEN, relay: { enabled: false }, tools: { enabled: false } },
}), { mode: 0o600 });
const daemon = spawn("paseo", ["daemon", "run", "--home", home], { stdio: ["ignore", "pipe", "pipe"] });
let diagnostics = "";
for (const stream of [daemon.stdout, daemon.stderr]) {
  stream.on("data", bytes => { diagnostics = (diagnostics + bytes).slice(-6000); });
}
const client = new DaemonClient({
  url: "ws://127.0.0.1:6767/ws", clientId: "agentkernel-comparison", reconnect: { enabled: false },
});
try {
  for (let i = 0; ; i++) {
    if (daemon.exitCode !== null || i >= 60) throw new Error("Paseo never became reachable");
    try {
      const state = JSON.parse(execFileSync("paseo", ["--json", "status", "--home", home],
        { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "pipe"] }));
      if (state.connectedDaemon === "reachable" || state.connectedDaemon?.status === "reachable" ||
          state.workerPid || state.daemon?.workerPid) break;
    } catch { /* status can race the supervisor */ }
    await pause(500);
  }
  await client.connect();
  const nonce = randomUUID();
  const proof = await client.invokePluginRpc("ak-review", "coordination.probe", { nonce });
  assert.equal(proof.result, "received-" + nonce);
  console.log("Live Paseo plugin served the single-slot delegation via WebSocket", { nonce });
  assert.equal(process.argv[2], "paseo-probe");
} catch (err) {
  console.error(diagnostics.split("\n").filter(l => /error|failed|plugin|invalid/i.test(l)).slice(-8)
    .map(l => l.replaceAll(process.env.HOME, "<home>").slice(0, 230)).join("\n"));
  throw err;
} finally {
  await client.close().catch(() => {});
  daemon.kill("SIGTERM");
}
