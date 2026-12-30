import { createHash } from "node:crypto";
import { canonical } from "agentkernel-scheduler/v2";

export function creationKey({ scope, source, account, operation }) {
  const parts = [scope, source, account, operation];
  if (parts.some(id => typeof id !== "string" || !id.trim())) throw new TypeError("Missing creation identity");
  return "ak-" + createHash("sha256").update(canonical(parts)).digest("hex");
}

export async function createWorkspace(client, authority, input, onEvent) {
  if (authority.authorized !== true) throw new Error("Workspace creation denied");
  if (client.hostFeatures()?.creationLifecycle !== true) throw new Error("Creation receipts unavailable");
  const key = creationKey(authority);
  const result = await client.createWorkspace({ ...input, idempotencyKey: key, onEvent });
  if (result.creation && (result.creation.kind !== "workspace" || result.creation.idempotencyKey !== key ||
      (input.workspaceId && result.creation.workspaceId !== input.workspaceId))) {
    throw new Error("Unrelated workspace receipt");
  }
  return result;
}
