import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { WebSocket } from "ws";

const [, , phase, side, output, modulePath] = process.argv;
const home = process.env.HOME;
const workspaceId = "wks_0123456789abcdef";
const agentId = "11111111-1111-4111-8111-111111111111";
const request = {
  workspaceId, source: { kind: "managed_directory" }, title: "Review",
  ...(phase === "agent" && { agent: { provider: "codex", agentId } }),
};
const authority = { authorized: true, scope: "project", account: "owner", source: "editor", operation: "one" };
const adapter = side === "managed" ? await import(pathToFileURL(modulePath)) : null;
const keyFor = metadata => adapter ? adapter.creationKey(metadata) : metadata.operation;
const calls = [];
const progress = [];

function deadline(promise, label) {
  let timer;
  const expiry = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + " timed out")), 30_000);
  });
  return Promise.race([promise, expiry]).finally(() => clearTimeout(timer));
}

function inspect() {
  const db = new DatabaseSync(join(home, "paseo.db"), { readOnly: true });
  try {
    const rows = db.prepare("SELECT identity, phase, in_flight, snapshot_json FROM creation_receipts").all();
    assert.equal(rows.length, 1);
    const [receipt] = rows;
    const snapshot = JSON.parse(receipt.snapshot_json);
    assert.equal(snapshot.idempotencyKey, keyFor(authority));
    assert.equal(snapshot.workspaceId, workspaceId);
    assert.equal(snapshot.agentId, phase === "agent" ? agentId : null);
    const claims = db.prepare("SELECT identity, claim_hash FROM creation_claims").all();
    assert.ok(claims.every(c => c.identity === receipt.identity));
    const workspaces = db.prepare("SELECT workspace_id, record_json FROM workspaces").all();
    assert.equal(workspaces.length, 1);
    assert.equal(workspaces[0].workspace_id, workspaceId);
    const record = JSON.parse(workspaces[0].record_json);
    assert.equal(record.isPaseoOwnedDirectory, true);
    const base = join(home, "workspaces");
    assert.deepEqual(readdirSync(base), [workspaceId]);
    const dir = join(base, workspaceId);
    assert.equal(realpathSync(record.cwd), realpathSync(dir));
    const file = statSync(dir);
    return {
      first: { phase: receipt.phase, inFlight: receipt.in_flight, claims: claims.length, instances: workspaces.length },
      identity: [receipt.identity, claims.map(c => c.claim_hash).sort(), record.createdAt, file.dev, file.ino],
      snapshot,
    };
  } finally {
    db.close();
  }
}

async function trial(reopening) {
  const worker = fork(resolve("src/server/daemon-worker.ts"), [], {
    execArgv: ["--import", "tsx"], silent: true,
    env: {
      PATH: process.env.PATH, HOME: home, USERPROFILE: home, PASEO_HOME: home, CI: "true",
      CODEX_HOME: join(home, ".codex"), AK_BOUNDARY: phase,
      PASEO_LISTEN: "127.0.0.1:0", PASEO_RELAY_ENABLED: "false",
      PASEO_WEB_UI_ENABLED: "false", PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
    },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  const exited = once(worker, "exit");
  const heartbeat = setInterval(() => {
    if (worker.connected) worker.send({ type: "paseo:supervisor-heartbeat" });
  }, 500);
  const ready = Promise.withResolvers();
  const hit = Promise.withResolvers();
  const milestone = Promise.withResolvers();
  worker.on("message", message => {
    if (message.type === "paseo:ready") ready.resolve(message.listen);
    if (message.type === "ak:barrier") hit.resolve(message.id);
    if (message.type === "ak:provision" || message.type === "ak:provider" || message.type === "ak:connected") {
      calls.push([message.type.slice(3), message.id, message.provider]);
    }
  });
  let client;
  try {
    const listen = await deadline(Promise.race([ready.promise, exited.then(() => null)]), "boot");
    assert.match(listen, /^127\.0\.0\.1:\d+$/);
    client = new DaemonClient({
      url: `ws://${listen}/ws`, clientId: reopening ? "creation-recovery" : "creation-first",
      appVersion: "0.23.1", reconnect: { enabled: false },
      capabilities: { [CLIENT_CAPS.projectlessWorkspaces]: true },
      webSocketFactory: (url, options) => new WebSocket(url, options?.protocols, { headers: options?.headers }),
    });
    await deadline(client.connect(), "connect");
    function create(input, metadata = authority, onEvent) {
      return adapter ? adapter.createWorkspace(client, metadata, input, onEvent)
        : client.createWorkspace({ ...input, idempotencyKey: keyFor(metadata), onEvent });
    }
    if (!reopening) {
      const pending = create(request, authority, snapshot => {
        progress.push(snapshot.phase);
        if (snapshot.phase === (phase === "agent" ? "workspace_ready" : "accepted")) {
          milestone.resolve(snapshot.workspaceId);
        }
      });
      if (phase !== "stock") {
        const completed = pending.then(response => {
          throw new Error("Expected process barrier, got " + (response.error ?? "completed"));
        });
        const [observed, marker] = await deadline(Promise.race([
          Promise.all([milestone.promise, hit.promise]), completed,
        ]), "creation barrier");
        assert.equal(observed, workspaceId);
        assert.equal(marker, phase === "agent" ? agentId : workspaceId);
        assert.ok(worker.kill("SIGKILL"));
        assert.deepEqual(await deadline(exited, "death"), [null, "SIGKILL"]);
        return { killed: true };
      }
      const response = await deadline(pending, "creation");
      assert.equal(response.error, null);
      assert.equal(response.workspace.id, workspaceId);
      assert.equal(response.creation.phase, "completed");
    } else {
      const replay = await deadline(create(request), "first replay");
      const again = await deadline(create(request), "second replay");
      assert.deepEqual(replay.creation, again.creation);
      assert.equal(replay.creation.workspaceId, workspaceId);
      if (phase === "stock") {
        assert.equal(replay.error, null);
        assert.equal(replay.workspace.id, workspaceId);
      } else {
        assert.equal(replay.error, "workspace_request_outcome_unknown");
        assert.equal(replay.creation.failedStage, phase);
      }
      const conflict = await deadline(create({ ...request, title: "Changed" }), "conflict");
      const other = await deadline(create(request, { ...authority, operation: "other" }), "claim conflict");
      if (adapter) {
        assert.notEqual(keyFor(authority), keyFor({ ...authority, account: "second" }));
        await assert.rejects(create(request, { ...authority, authorized: false }), /denied/);
      }
      return { replay: replay.creation, conflict: conflict.error, claimConflict: other.error };
    }
    return { killed: false };
  } finally {
    clearInterval(heartbeat);
    try {
      if (client) await deadline(client.close(), "disconnect");
      if (worker.connected) {
        worker.send({ type: "paseo:graceful-shutdown", reason: "test_shutdown" });
        assert.deepEqual(await deadline(exited, "shutdown"), [0, null]);
      }
    } finally {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
    }
  }
}

const start = process.hrtime.bigint();
const initial = await trial(false);
const before = inspect();
const { replay, conflict, claimConflict } = await trial(true);
const after = inspect();
assert.deepEqual(after.identity, before.identity);
assert.equal(replay.revision, after.snapshot.revision);
assert.equal(after.snapshot.revision, before.snapshot.revision + Number(initial.killed));
assert.deepEqual(calls, phase === "stock" ? [] : [
  ["provision", workspaceId, undefined],
  ...(phase === "agent" ? [["provider", agentId, undefined], ["connected", agentId, "codex"]] : []),
]);
writeFileSync(output, JSON.stringify({
  phase, first: before.first, progress, killed: initial.killed, replay: replay.phase,
  outcomeUnknown: replay.outcomeUnknown === true, conflict, claimConflict,
  sameInstance: true, sameRevision: true, calls: phase === "stock" ? null : calls.map(row => row[0]),
  elapsedNs: Number(process.hrtime.bigint() - start), maxRSSKiB: process.resourceUsage().maxRSS,
}) + "\n");
