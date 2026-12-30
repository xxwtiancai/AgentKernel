import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createMemoryDeviceKeyStore, generateDeviceKeypair } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { PARENT_AGENT_ID_LABEL, PARENT_SERVER_ID_LABEL } from "@getpaseo/protocol/agent-labels";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { openStore } from "agentkernel-scheduler/sqlite";
import { canonical } from "agentkernel-scheduler/v2";
import pino from "pino";
import { WebSocket } from "ws";
import { createPaseoDaemon } from "./src/server/bootstrap.ts";
import { loadConfig } from "./src/server/config.ts";
import { createPaseoToolCatalog } from "./src/server/agent/tools/paseo-tools.ts";
import { answerFromToolPolicy } from "./src/server/agent/tool-policy.ts";
import { CodexAppServerAgentClient } from "./src/server/agent/providers/codex-app-server-agent.ts";

const [, , side, output] = process.argv;
const managed = side === "managed";
const home = process.env.HOME;
const logger = pino({ level: "silent" });
const requests = new Map();
const sessions = new Map();
const create = CodexAppServerAgentClient.prototype.createSession;
CodexAppServerAgentClient.prototype.createSession = async function (config, launch, options) {
  const session = await create.call(this, config, launch, options);
  if (launch?.agentId) sessions.set(launch.agentId, session);
  return session;
};
const devices = [];
const permissions = ["workspace.read", "workspace.write"];
const response = { behavior: "deny", message: "Declined" };
const scope = "review";
const db = join(home, "decisions.sqlite");
const store = managed ? openStore(db, scope) : null;
const observed = { refused: [], modelRequests: 0, gates: [] };
const firewall = createServer((request, reply) => {
  if (request.method === "POST") observed.modelRequests++;
  request.resume();
  reply.writeHead(403).end();
});
firewall.listen(11435, "127.0.0.1");
await once(firewall, "listening");
const daemon = await createPaseoDaemon(loadConfig(home), logger);
const { agentManager, agentStorage } = daemon;
const serverId = daemon.getServerId();
const mcp = new Client({ name: "ak-permission", version: "1.0.0" });
let endpoint;

async function connect(invite) {
  const client = new DaemonClient({
    url: "ws://" + endpoint + "/ws", clientId: "ak-device-" + devices.length, appVersion: "0.23.1",
    deviceKeyStore: createMemoryDeviceKeyStore(generateDeviceKeypair()), reconnect: { enabled: false },
    ...(invite && { invite }), capabilities: { [CLIENT_CAPS.deviceAuth]: true,
      [CLIENT_CAPS.evolvableHelloRejection]: true, [CLIENT_CAPS.projectlessWorkspaces]: true,
      [CLIENT_CAPS.ownedSubscriptions]: true },
    webSocketFactory: (url, options) => new WebSocket(url, options?.protocols, { headers: options?.headers }),
  });
  devices.push(client);
  await client.connect();
  return client;
}

function hasRequest(agent, id) {
  const manager = agentManager.getPendingPermissions(agent.id).some(p => p.id === id);
  const provider = agent.session.getPendingPermissions().some(p => p.id === id);
  assert.equal(manager, provider);
  return manager;
}

async function propose(agent, label) {
  const session = sessions.get(agent.id);
  assert.ok(session);
  assert.equal(session.id, agent.session.id);
  session.emitSyntheticPlanApprovalRequest(label);
  const [request] = agent.session.getPendingPermissions();
  assert.equal(request.kind, "plan");
  await agentManager.drainSessionEvents(agent.id);
  assert.ok(hasRequest(agent, request.id));
  return request.id;
}

try {
  await daemon.start();
  const listener = daemon.getListenTarget();
  assert.equal(listener.type, "tcp");
  endpoint = "127.0.0.1:" + listener.port;
  const admin = await connect();
  await admin.setAccessPolicy({ mode: "protected" });
  const invitation = await admin.createAccessInvitation({
    targetKind: "new_account", targetLabel: "Reviewer", targetPermissions: permissions,
  });
  const reviewer = await connect(invitation.token);
  const account = (await reviewer.getAccessStatus()).currentAccount;
  assert.equal(account.service, false);
  observed.distinctAccounts = account.id !== (await admin.getAccessStatus()).currentAccount.id;
  const workspaceId = "wks_0123456789abcdef";
  const agentId = randomUUID();
  const workspace = await admin.createWorkspace({
    source: { kind: "managed_directory" }, workspaceId, title: "Permission review",
    agent: { provider: "codex", agentId }, idempotencyKey: "lead",
  });
  assert.equal(workspace.error, null);
  assert.equal(workspace.creation.agentId, agentId);
  const lead = agentManager.getAgent(agentId);
  const config = { provider: "codex", cwd: lead.cwd };
  const child = await agentManager.createAgent(config, undefined, { workspaceId,
    labels: { [PARENT_AGENT_ID_LABEL]: lead.id, [PARENT_SERVER_ID_LABEL]: serverId } });
  const peer = await agentManager.createAgent(config, undefined, { workspaceId });
  const token = agentManager.getAgentMcpToken(lead.id);
  assert.ok(token);
  const url = new URL("http://" + endpoint + "/_internal/mcp/agents");
  const headers = { Authorization: "Bearer " + token };
  await mcp.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  observed.terminalOffered = (await mcp.listTools()).tools.some(t => t.name === "send_terminal_keys");
  const target = await agentStorage.get(child.id);
  assert.equal(target.workspaceId, workspaceId);
  const facts = { mode: "L2", namespace: "paseo.permission", policy: "named", generation: 1,
    principal: "issuer", instance: "issuer", authorized: true, nowMs: Date.now(), capacity: 0, targets: {} };
  const native = { serverId, agentManager, agentStorage, logger };
  async function protect(agent) {
    const { protectTarget } = await import("./named.mjs");
    protectTarget({ ...native, catalog: createPaseoToolCatalog(native), facts, scope,
      generation: 1, policy: facts.policy, build: "45e16b0b7e6ab5f51d3eb2784b25d0cab395990c" },
      store, agent.id, id => requests.get(id));
  }
  if (managed) await protect(child);
  async function issue(task) {
    const id = await propose(child, task);
    const item = { id, agentId: child.id, createdAt: target.createdAt, workspaceId,
      serverId, scope, assignee: canonical([account.id, null]), version: 1 };
    requests.set(id, { item, response });
    if (managed) {
      const post = fact => store.apply({ schema: 2, scope, actor: facts.principal, id: task + fact.kind, fact }, facts);
      post({ kind: "submit", task, lane: task, input: "approval", to: child.id, after: [] });
      post({ kind: "gate", task, epoch: 0, id: canonical(item), to: item.assignee });
    }
    return id;
  }

  const unrelated = await propose(peer, "Peer plan");
  const first = await issue("first");
  const list = await mcp.callTool({ name: "list_pending_permissions", arguments: {} });
  assert.equal(list.isError === true, false);
  observed.visible = list.structuredContent.permissions.map(p => {
    assert.equal(p.request.id, first);
    return p.agentId === child.id ? "child" : "unexpected";
  });
  const asAgent = (agentId, requestId) => mcp.callTool({
    name: "respond_to_permission", arguments: { agentId, requestId, response },
  });
  for (const [label, id, request, reason] of [
    ["self", lead.id, first, /itself/], ["peer", peer.id, unrelated, /descendant/],
  ]) {
    const refused = await asAgent(id, request);
    assert.equal(refused.isError, true);
    assert.match(JSON.stringify(refused.content), reason);
    observed.refused.push(label);
  }
  const answer = () => reviewer.respondToPermissionAndWait(child.id, first, response);
  await admin.updateAccessAccount({ accountId: account.id, permissions: ["workspace.read"] });
  await assert.rejects(answer(), error => {
    observed.revoked = error.code;
    return error.code === "access_denied";
  });
  observed.pendingAfterRevocation = hasRequest(child, first);
  await admin.updateAccessAccount({ accountId: account.id, permissions });
  const receipt = await answer();
  assert.equal(receipt.agentId, child.id);
  assert.equal(receipt.requestId, first);
  observed.response = receipt.resolution.behavior;
  observed.providerPendingAfterAnswer = child.session.getPendingPermissions().some(p => p.id === first);
  observed.managerPendingAfterAnswer = agentManager.getPendingPermissions(child.id).some(p => p.id === first);

  const second = await issue("second");
  assert.notEqual(first, second);
  if (managed) {
    await assert.rejects(admin.respondToPermissionAndWait(child.id, second, response),
      /Named permission denied/);
    observed.pendingAfterOwner = hasRequest(child, second);
  }
  const substitution = await asAgent(child.id, second);
  if (substitution.isError) {
    assert.match(JSON.stringify(substitution.content), /Named permission denied/);
    observed.agentSubstitution = "refused";
  } else {
    assert.equal(substitution.structuredContent.success, true);
    observed.agentSubstitution = "consumed";
  }
  observed.protectedPending = hasRequest(child, second);
  observed.peerPending = hasRequest(peer, unrelated);
  if (managed) {
    const readback = openStore(db, scope);
    try {
      const { gates } = readback.read();
      assert.deepEqual(gates.map(g => g.task), ["first", "second"]);
      observed.gates = gates.map(g => g.answer ?? null);
    } finally {
      readback.close();
    }
  }
  await agentManager.closeAgent(lead.id);
  assert.equal(agentManager.getAgentMcpToken(lead.id), null);
  const closed = await fetch(url, {
    method: "POST", headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  observed.tokenAfterClose = closed.status;
  await closed.arrayBuffer();

  if (managed) {
    const policyAgent = async toolPolicy => {
      const agent = await agentManager.createAgent({ ...config, toolPolicy }, undefined, { workspaceId });
      await protect(agent);
      return agent;
    };
    const auto = await policyAgent({ preapproved: [{ kind: "tool", name: "CodexPlanApproval" }], unmatched: "ask" });
    const pending = await propose(auto, "Named approval");
    const rule = answerFromToolPolicy(auto.config.toolPolicy, auto.session.getPendingPermissions()[0]);
    const denied = await policyAgent({ preapproved: [], unmatched: "deny" });
    sessions.get(denied.id).emitSyntheticPlanApprovalRequest("No automatic grant");
    const [request] = denied.session.getPendingPermissions();
    assert.equal(answerFromToolPolicy(denied.config.toolPolicy, request).behavior, "deny");
    await agentManager.drainSessionEvents(denied.id);
    observed.policy = {
      matchingRule: rule.behavior, namedPending: hasRequest(auto, pending),
      automaticDenial: !hasRequest(denied, request.id),
    };
  }
} finally {
  CodexAppServerAgentClient.prototype.createSession = create;
  await mcp.close();
  for (const client of devices) await client.close();
  await daemon.stop();
  firewall.closeAllConnections();
  firewall.close();
  store?.close();
  writeFileSync(output, JSON.stringify(observed) + "\n", { flag: "wx" });
}
