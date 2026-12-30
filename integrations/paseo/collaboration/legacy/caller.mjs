import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { CLIENT_CAPS } from "@getpaseo/protocol/client-capabilities";
import { WebSocket } from "ws";
import { openChannel } from "../managed/review/server/review/channel.mjs";
import { bindOwner, identify } from "./auth.mjs";

export async function openLegacy({ endpoint, home, clients, bounded, row }) {
  const { listen, ownerEndpoint, serverId } = endpoint;
  assert.match(listen, /^127\.0\.0\.1:\d+$/);
  const socket = lstatSync(ownerEndpoint);
  assert.ok(socket.isSocket());
  assert.equal(socket.uid, process.getuid());
  assert.equal(socket.mode & 0o777, 0o600);

  const user = new DaemonClient({
    url: "ws://" + listen + "/ws", clientId: "pair-owner", appVersion: "0.22.4",
    reconnect: { enabled: false },
    capabilities: { [CLIENT_CAPS.evolvableHelloRejection]: true,
      [CLIENT_CAPS.projectlessWorkspaces]: true, [CLIENT_CAPS.ownedSubscriptions]: true },
    webSocketFactory: (_, options) => new WebSocket("ws+unix://" + ownerEndpoint + ":/ws",
      options?.protocols, { headers: { ...options?.headers, host: listen } }),
  });
  clients.push(user);
  await bounded(user.connect(), "connect-owner");
  const snapshot = async () => {
    const live = await user.listConnectedClients();
    assert.equal(user.getLastServerInfoMessage()?.serverId, serverId);
    return live;
  };
  const first = await bounded(snapshot(), "identify-owner");
  const { owner } = identify(first, serverId);
  const binding = { serverId, owner, arm: row.arm, installation: randomUUID() };
  const { scope } = bindOwner(binding, first, serverId);
  async function verifyOwner() {
    bindOwner(binding, await snapshot(), serverId);
  }

  // Probe the real legacy plugin contract in both arms. It cannot authorize
  // dispatch, so both submissions originate from the same owner connection.
  await bounded(user.patchDaemonConfig({ pluginsEnabled: true }), "enable-legacy");
  const installed = await bounded(user.installDirectoryPlugin(resolve("legacy/plugin")), "install-legacy");
  assert.equal(installed.status, "running");
  const plugin = await bounded(user.invokePluginRpc("ak-legacy", "schedule.control",
    { op: "inspect" }), "inspect-legacy");
  assert.deepEqual(plugin, { service: true, account: false, origin: false, host: false, dataDir: false });
  await bounded(verifyOwner(), "verify-owner");
  const directory = join(home, "legacy-review");
  mkdirSync(directory, { mode: 0o700 });
  writeFileSync(join(directory, "binding.json"), JSON.stringify(binding), { flag: "wx", mode: 0o600 });
  const live = first.sessions.find(item => item.isCurrentSession);
  row.legacy = { plugin, transport: live.transport, authMethod: live.authMethod,
    principal: live.principalId, permissions: [...live.permissions].sort() };

  async function submit(action) {
    await verifyOwner();
    assert.equal(row.arm, "managed");
    const channel = openChannel(directory, scope);
    try {
      const { messageId, recipientId, text } = channel.submission(action, owner);
      const result = await user.sendMessage(recipientId, text, { activeTurnBehavior: "queue", messageId });
      assert.equal(result.deliveryStatus, "queued");
      assert.equal(result.messageId, messageId);
      return { message: result.messageId, status: "submitted" };
    } finally {
      channel.close();
    }
  }
  return { admin: user, user, scope, owner, directory, verifyOwner, submit };
}
