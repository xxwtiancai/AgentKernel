import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import pino from "pino";
import { PARENT_AGENT_ID_LABEL, PARENT_SERVER_ID_LABEL } from "@getpaseo/protocol/agent-labels";
import { openStore } from "agentkernel-scheduler/sqlite";
import { canonical } from "agentkernel-scheduler/v2";
import { AgentManager } from "./src/server/agent/agent-manager.ts";
import { AgentStorage, agentStorageSchema } from "./src/server/agent/agent-storage.ts";
import { ProviderSnapshotManager } from "./src/server/agent/provider-snapshot-manager.ts";
import { createPaseoToolCatalog } from "./src/server/agent/tools/paseo-tools.ts";
import { answerFromToolPolicy, inheritToolPolicy } from "./src/server/agent/tool-policy.ts";
import { SessionAuthorization } from "./src/server/authorization/index.ts";
import { openDaemonDatabase } from "./src/server/database/index.ts";
import { answer, approval, principal, visible } from "./scope.mjs";

const logger = pino({ level: "silent" });
const home = process.env.HOME;
const serverId = "srv_local";
const scope = "project";
const createdAt = "2026-12-30T00:00:00.000Z";
const workspaceId = "wks_1";
const db = openDaemonDatabase({ path: join(home, "paseo.db"), modules: [agentStorageSchema], logger });
const agentStorage = new AgentStorage(join(home, "agents"), logger, { database: db });
const agentManager = new AgentManager({ logger, registry: agentStorage });
const providerSnapshotManager = new ProviderSnapshotManager({ logger });
const dbPath = join(home, "managed.sqlite");
const store = openStore(dbPath, scope);
const rights = ["workspace.read", "workspace.write"];
const facts = { mode: "L2", namespace: "seed", policy: "v1", generation: 1, principal: "issuer",
  instance: "issuer", authorized: true, nowMs: 100, capacity: 0, targets: {} };

function identity(agentId, options = {}) {
  const account = { id: "alice", label: "Alice", permissions: rights, service: false, metadata: {} };
  const origin = { sessionId: "S", transport: "direct", ...(agentId && { agentId }) };
  const authorization = new SessionAuthorization(options.permissions ?? rights, {
    workspaceIds: [options.workspace ?? workspaceId],
  });
  const native = { serverId, agentManager, agentStorage, providerSnapshotManager, logger };
  const catalog = createPaseoToolCatalog({
    ...native, callerAgentId: agentId, allowedPermissions: new Set(authorization.listPermissions()),
    paseoToolPolicy: { enabled: true, disabledTools: options.disabled ?? [] },
  });
  return { ...native, caller: { account, origin }, authorization, catalog, scope, facts, policy: "v1",
    generation: 1, build: "45e16b0b7e6ab5f51d3eb2784b25d0cab395990c" };
}

try {
  for (const [id, parent, server] of [
    ["lead"], ["child", "lead"], ["grandchild", "child"], ["peer"], ["foreign", "lead", "srv_other"],
  ]) {
    const labels = parent ? { [PARENT_AGENT_ID_LABEL]: parent, [PARENT_SERVER_ID_LABEL]: server ?? serverId } : {};
    await agentStorage.upsert({ id, provider: "codex", cwd: home, workspaceId, createdAt, updatedAt: createdAt,
      labels, metadata: {}, lastStatus: "closed" });
  }
  const lead = identity("lead");
  const person = identity();
  const nativeRefusals = [];
  for (const id of ["lead", "peer", "foreign"]) {
    await assert.rejects(lead.catalog.executeTool("respond_to_permission", {
      agentId: id, requestId: "request", response: { behavior: "allow" },
    }), /itself|descendant/);
    nativeRefusals.push(id);
  }
  const reader = identity("lead", { permissions: ["workspace.read"] });
  const disabled = identity("lead", { disabled: ["respond_to_permission"] });
  assert.ok(lead.catalog.getTool("respond_to_permission"));
  assert.ok(reader.catalog.getTool("list_pending_permissions"));
  assert.equal(reader.catalog.getTool("respond_to_permission"), undefined);
  assert.equal(disabled.catalog.getTool("respond_to_permission"), undefined);

  const tool = { kind: "mcp", server: "review", tool: "merge" };
  const original = { preapproved: [tool], unmatched: "deny" };
  const inherited = inheritToolPolicy({ preapproved: [], unmatched: "ask" }, original);
  const request = { kind: "tool", id: "request", name: "merge", mcp: { server: tool.server, tool: tool.tool } };
  const preapprovals = [
    answerFromToolPolicy(original, request), answerFromToolPolicy(original, { ...request, mcp: undefined }),
    answerFromToolPolicy(original, { ...request, mcp: { server: "other", tool: "merge" } }),
    answerFromToolPolicy(inherited, request),
  ].map(result => result.behavior);

  const jobs = ["child", "grandchild", "peer", "foreign", "lead", "human"];
  const pending = Object.fromEntries(jobs.map(id => [id, {
    id, agentId: id === "human" ? "child" : id, workspaceId, createdAt, serverId, scope,
    assignee: principal(id === "human" ? person.caller : lead.caller), version: 1,
  }]));
  for (const task of jobs) {
    const post = fact => store.apply({ schema: 2, scope, actor: facts.principal, id: task + fact.kind, fact }, facts);
    post({ kind: "submit", task, lane: task, input: "approval", to: pending[task].agentId, after: [] });
    post({ kind: "gate", task, epoch: 0, id: canonical(pending[task]), to: pending[task].assignee });
  }
  const seen = await visible(reader, Object.values(pending));
  assert.deepEqual(seen.map(item => item.id), ["child", "grandchild", "human"]);
  const proof = (actor, item, choice = "allow") => ({ request: approval(actor, item, choice), allowed: true });
  const stale = identity("lead");
  const earlier = proof(stale, pending.child);
  stale.generation++;
  const revoked = identity("lead");
  revoked.authorization.replacePermissions(["workspace.read"]);
  const service = identity();
  service.caller.account.service = true;
  const schedule = identity();
  schedule.caller.origin.scheduleId = "cron";
  const terminal = identity("lead");
  assert.ok(terminal.catalog.getTool("send_terminal_keys"));
  const revokedCaller = { ...lead, facts: { ...lead.facts, authorized: false } };
  const denied = [];
  for (const [name, actor, item, evidence] of [
    ["self", lead, pending.lead], ["peer", lead, pending.peer], ["foreign", lead, pending.foreign],
    ["human", lead, pending.human], ["service", service, pending.human], ["schedule", schedule, pending.human],
    ["reader", reader, pending.child], ["disabled", disabled, pending.child],
    ["revoked-caller", revokedCaller, pending.child],
    ["terminal", terminal, pending.child, null], ["revoked", revoked, pending.child],
    ["workspace", identity("lead", { workspace: "another" }), pending.child],
    ["stale", stale, pending.child, earlier], ["swapped", lead, pending.child, proof(lead, pending.grandchild)],
    ["changed", lead, pending.child, proof(lead, pending.child, "deny")],
  ]) {
    const before = store.read();
    await assert.rejects(answer(actor, store, item, "allow", evidence === undefined ? proof(actor, item) : evidence),
      /Permission denied/);
    assert.deepEqual(store.read(), before);
    denied.push(name);
  }
  for (const [actor, item, choice] of [[lead, pending.child, "allow"], [person, pending.human, "deny"]]) {
    const submit = () => answer(actor, store, item, choice, proof(actor, item, choice));
    assert.equal((await submit()).outcome, "applied");
    assert.equal((await submit()).outcome, "duplicate");
  }
  const readback = openStore(dbPath, scope);
  try {
    const { gates } = readback.read();
    writeFileSync(process.argv[2], JSON.stringify({
      nativeRefusals, visible: [...new Set(seen.map(item => item.agentId))], preapprovals, denied,
      disabled: !disabled.catalog.getTool("respond_to_permission"),
      resolutions: gates.filter(g => g.answer !== undefined).map(g => [g.task, g.answer]),
      stillPending: gates.filter(g => g.answer === undefined).map(g => g.task),
    }) + "\n", { flag: "wx" });
  } finally {
    readback.close();
  }
} finally {
  store.close();
  providerSnapshotManager.destroy();
  await agentManager.flush();
  await agentStorage.flush();
  db.close();
}
