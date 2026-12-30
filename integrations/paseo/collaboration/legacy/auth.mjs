import { createHash } from "node:crypto";

const digest = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const action = /^ak2-[0-9a-f]{64}$/;
const required = ["access.manage", "workspace.manage", "workspace.write"];

export function identify(snapshot, serverId) {
  const current = snapshot.sessions.filter(item => item.isCurrentSession === true);
  const [live] = current;
  if (typeof serverId !== "string" || !serverId.trim() || current.length !== 1 ||
      typeof live.sessionId !== "string" || !live.sessionId.trim() || live.socketCount !== 1 ||
      live.principalId !== "owner" || live.transport !== "local_ipc" || live.authMethod !== "local_credential" ||
      live.viaSessionId || live.servesHostLink || !Array.isArray(live.permissions) ||
      !required.every(permission => live.permissions.includes(permission))) {
    throw new Error("Verified local review owner required");
  }
  return { owner: digest("paseo.owner", serverId, live.sessionId), permissions: live.permissions };
}

export function bindOwner(binding, snapshot, serverId) {
  const caller = identify(snapshot, serverId);
  if (serverId !== binding.serverId || caller.owner !== binding.owner ||
      typeof binding.installation !== "string" || !uuid.test(binding.installation) ||
      !["managed", "native", "routes"].includes(binding.arm)) throw new Error("Review owner changed");
  return { ...caller, managed: binding.arm === "managed",
    scope: digest("paseo.review", serverId, binding.installation) };
}

// This host has no preserved queue caller. Keep the live session callback in
// the daemon and fail closed if the message outlives it or the daemon restarts.
export function capture(agent, request, check) {
  const { messageId, text } = request;
  const expected = check();
  if (typeof messageId !== "string" || !(expected.managed ? action : uuid).test(messageId) ||
      typeof text !== "string" || !text.trim() || request.activeTurnBehavior !== "queue" ||
      request.sourceAgentId || request.sourceAgentServerId || request.sessionMode || request.providerSwitch ||
      request.images?.length || request.attachments?.length) throw new Error("Unsupported review input");
  return batch => {
    const live = check();
    if (live.owner !== expected.owner || live.scope !== expected.scope || live.managed !== expected.managed ||
        batch.recipientId !== agent || batch.messageIds.length !== 1 || batch.messageIds[0] !== messageId ||
        batch.prompt !== text || batch.providerSwitch || batch.sessionMode || batch.uploadedImages.length) {
      throw new Error("Review input changed");
    }
    return live;
  };
}
