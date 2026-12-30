import assert from "node:assert/strict";
import { test } from "node:test";
import { identify, bindOwner, capture } from "./auth.mjs";

const permissions = ["access.manage", "workspace.manage", "workspace.write"];
const current = { principalId: "owner", authMethod: "local_credential", transport: "local_ipc",
  sessionId: "session", isCurrentSession: true, socketCount: 1, permissions };
const server = "daemon";
const installation = "9dfd379b-c6b1-4a41-a49d-77fc52122d44";
const messageId = "ak2-" + "0".repeat(64);
const request = { activeTurnBehavior: "queue", text: "review", messageId };
const batch = { recipientId: "agent", messageIds: [messageId], prompt: request.text, uploadedImages: [] };
const snapshot = (...sessions) => ({ sessions });
const binding = { serverId: server, installation, arm: "managed", owner: identify(snapshot(current), server).owner };

test("only the authenticated owner on its local credential socket is eligible", () => {
  for (const change of [
    { principalId: "delegate" }, { authMethod: "plugin" }, { transport: "loopback" },
    { sessionId: "" }, { isCurrentSession: false }, { viaSessionId: "relay" }, { servesHostLink: true },
    { socketCount: 0 }, { socketCount: 2 },
    ...permissions.map(missing => ({ permissions: permissions.filter(p => p !== missing) })),
  ]) assert.throws(() => identify(snapshot({ ...current, ...change }), server));
  assert.throws(() => identify(snapshot(current, current), server));
  assert.throws(() => identify(snapshot(current), ""));
  const owner = bindOwner(binding, snapshot(current), server);
  assert.equal(owner.owner, binding.owner);
  assert.match(owner.scope, /^[0-9a-f]{64}$/);
  assert.throws(() => bindOwner(binding, snapshot(current), "other"));
  assert.throws(() => bindOwner(binding, snapshot({ ...current, sessionId: "other" }), server));
  for (const change of [{ installation: "" }, { installation: [installation] }, { arm: "unknown" }]) {
    assert.throws(() => bindOwner({ ...binding, ...change }, snapshot(current), server));
  }
});

test("a queued message must still have its original live owner at admission", () => {
  let live = current;
  const check = () => bindOwner(binding, snapshot(live), server);
  const admit = capture("agent", request, check);
  assert.equal(admit(batch).owner, binding.owner);
  for (const change of [{ socketCount: 0 }, { permissions: [] }, { sessionId: "new" }]) {
    live = { ...current, ...change };
    assert.throws(() => admit(batch));
  }
  let configuration = binding;
  const pinned = capture("agent", request, () => bindOwner(configuration, snapshot(current), server));
  configuration = { ...binding, installation: "3ea77789-ad26-4ea1-b42d-cad4aa5cd085" };
  assert.throws(() => pinned(batch));
  configuration = { ...binding, arm: "native" };
  assert.throws(() => pinned(batch));
});

test("ambiguous or changed deliveries cannot inherit the sender of the first message", () => {
  const check = () => bindOwner(binding, snapshot(current), server);
  const admit = capture("agent", request, check);
  for (const change of [
    { recipientId: "other" }, { messageIds: ["unbound"] }, { messageIds: [messageId, "other"] },
    { prompt: "changed" }, { providerSwitch: {} }, { sessionMode: "other" }, { uploadedImages: [{}] },
  ]) assert.throws(() => admit({ ...batch, ...change }));
  for (const change of [
    { sourceAgentId: "other" }, { sourceAgentServerId: "other" }, { sessionMode: "other" }, { providerSwitch: {} },
    { attachments: [{}] }, { images: [{}] }, { activeTurnBehavior: "interrupt" }, { messageId: "other" },
  ]) assert.throws(() => capture("agent", { ...request, ...change }, check));
  const native = () => bindOwner({ ...binding, arm: "native" }, snapshot(current), server);
  assert.throws(() => capture("agent", request, native));
  const plain = capture("agent", { ...request, messageId: installation }, native);
  assert.equal(plain({ ...batch, messageIds: [installation] }).managed, false);
});
