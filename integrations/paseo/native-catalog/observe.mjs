import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createMemoryDeviceKeyStore, generateDeviceKeypair } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import pino from "pino";
import { WebSocket } from "ws";
import { createPaseoDaemon } from "./src/server/bootstrap.ts";
import { loadConfig } from "./src/server/config.ts";
import { ownerRequest } from "./src/server/test-utils/owner-request.ts";

const [, , table, out] = process.argv;
const names = new Set(readFileSync(table, "utf8").trimEnd().split("\n").slice(1).map(row => row.split("\t")[0]));
const hash = value => createHash("sha256").update(value).digest("hex");
const stable = (_, value) => value && typeof value === "object" && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value;
const sample = { version: JSON.parse(readFileSync("package.json", "utf8")).version,
  capturedAt: new Date().toISOString(), modelRequests: 0, catalogs: {} };
const devices = [];
const firewall = createServer((request, reply) => {
  if (request.method === "POST") sample.modelRequests++;
  request.resume();
  reply.writeHead(403).end();
});
let address, phase = "start";
function save() {
  writeFileSync(join(out, "observed.json"), JSON.stringify({ ...sample, phase }) + "\n");
}

async function device(invite) {
  const client = new DaemonClient({
    url: "ws://" + address + "/ws", clientId: "catalog-" + devices.length, appVersion: sample.version,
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

async function list(daemon, label, agent, schedules = true) {
  phase = label;
  const tools = [];
  const seen = new Set();
  const cursors = new Set();
  const snapshot = sample.catalogs[label] = {
    caller: agent ? "agent-token" : "owner-ipc", schedules,
    disabled: agent ? daemon.agentManager.getPaseoToolPolicy(agent.id)?.disabledTools ?? [] : [],
    complete: false, pages: 0, tools,
  };
  save();
  const client = new Client({ name: "paseo-catalog", version: "1.0.0" });
  const token = agent && daemon.agentManager.getAgentMcpToken(agent.id);
  if (agent) assert.ok(token && daemon.agentManager.isAgentMcpCallerActive(agent.id));
  else assert.ok(daemon.getOwnerEndpoint());
  const init = agent ? { headers: { Authorization: "Bearer " + token } } : ownerRequest(daemon.getOwnerEndpoint());
  try {
    const url = new URL("http://" + address + "/_internal/mcp/agents");
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: init }));
    let cursor;
    do {
      assert.ok(snapshot.pages < 16);
      const page = await client.listTools(cursor ? { cursor } : {});
      snapshot.pages++;
      for (const { name, inputSchema } of page.tools) {
        assert.ok(!seen.has(name) && inputSchema?.type === "object");
        seen.add(name);
        tools.push({ name: names.has(name) ? name : "unknown-" + hash(name),
          schema: hash(JSON.stringify(inputSchema, stable)) });
      }
      cursor = page.nextCursor;
      if (cursor !== undefined) {
        assert.ok(typeof cursor === "string" && cursor.length > 0 && !cursors.has(cursor));
        cursors.add(cursor);
      }
    } while (cursor !== undefined);
    tools.sort((a, b) => a.name.localeCompare(b.name));
    snapshot.complete = true;
    save();
  } finally {
    await client.close();
    await init.dispatcher?.close();
  }
}

async function run() {
  firewall.listen(11435, "127.0.0.1");
  await once(firewall, "listening");
  const daemon = await createPaseoDaemon(loadConfig(process.env.HOME), pino({ level: "silent" }));
  try {
    await daemon.start();
    const listener = daemon.getListenTarget();
    assert.equal(listener.type, "tcp");
    address = "127.0.0.1:" + listener.port;
    phase = "authenticate";
    const admin = await device();
    await admin.setAccessPolicy({ mode: "protected" });
    const invite = await admin.createAccessInvitation({ targetKind: "new_account", targetLabel: "Limited",
      targetPermissions: ["workspace.read", "workspace.write"] });
    const restricted = await device(invite.token);
    const owner = (await admin.getAccessStatus()).currentAccount;
    const account = (await restricted.getAccessStatus()).currentAccount;
    assert.ok(owner.permissions.includes("daemon.manage") && !owner.service && !account.service);
    sample.distinctAccounts = owner.id !== account.id;
    sample.restrictedPermissions = [...account.permissions].sort();
    sample.ownerPermissions = [...owner.permissions].sort();
    await admin.getDaemonConfig();
    await assert.rejects(restricted.getDaemonConfig(), err => {
      if (err.code !== "access_denied") return false;
      sample.deviceConfig = err.code;
      return true;
    });
    phase = "setup";
    const groups = { browser: false, schedules: true, changeRequests: true, orchestration: true };
    const config = await admin.patchDaemonConfig({ tools: { enabled: true, groups }, pluginsEnabled: false });
    sample.pluginsEnabled = config.config.pluginsEnabled;
    assert.equal(sample.pluginsEnabled, false);
    sample.groups = config.config.tools.groups;
    const workspaceId = "wks_0123456789abcdef";
    const agentId = randomUUID();
    const workspace = await admin.createWorkspace({ source: { kind: "managed_directory" },
      workspaceId, title: "Catalog", agent: { provider: "codex", agentId }, idempotencyKey: "catalog" });
    assert.equal(workspace.error, null);
    const lead = daemon.agentManager.getAgent(agentId);
    assert.ok(lead?.session);
    async function create(key) {
      const agent = await restricted.createAgent({ provider: "codex", cwd: lead.cwd,
        workspaceId, idempotencyKey: key });
      const live = daemon.agentManager.getAgent(agent.id);
      assert.ok(live?.session);
      return live;
    }
    phase = "restricted-agent";
    const peer = await create("restricted");
    await list(daemon, "ownerIpc");
    await list(daemon, "ownerAgent", lead);
    await list(daemon, "restrictedAgent", peer);
    phase = "disable";
    await admin.patchDaemonConfig({ providers: { codex: {
      paseoTools: { enabled: true, disabledTools: ["send_terminal_keys"] },
    } } });
    const limited = await create("disabled");
    const agents = [lead, peer, limited];
    sample.distinctAgents = new Set(agents.map(agent => agent.id)).size;
    const records = await Promise.all(agents.map(agent => daemon.agentStorage.get(agent.id)));
    sample.sameWorkspace = records.every(record => record?.workspaceId === workspaceId);
    await list(daemon, "preexistingAgent", peer);
    await list(daemon, "disabledAgent", limited);
    phase = "change-group";
    const changed = await admin.patchDaemonConfig({ tools: { groups: { schedules: false } } });
    assert.equal(changed.config.tools.groups.schedules, false);
    await list(daemon, "schedulesOff", limited, false);
    phase = "complete";
  } finally {
    for (const client of devices) await client.close();
    await daemon.stop();
  }
}

try {
  await run();
} catch (error) {
  const category = ["ERR_ASSERTION", "access_denied", "handler_error"].includes(error.code) ? error.code : "unavailable";
  sample.failure = category;
  console.error("Observation failed during", phase, category);
  process.exitCode = 1;
} finally {
  save();
  firewall.closeAllConnections();
  firewall.close();
}
