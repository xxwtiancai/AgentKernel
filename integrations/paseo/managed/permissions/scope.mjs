import { canonical, decidePart } from "agentkernel-scheduler/v2";
import { createAgentCallerPolicy } from "./src/server/agent/agent-caller-policy.ts";

export function principal(caller) {
  const { account, origin } = caller;
  if (typeof account.id !== "string" || !account.id.trim() || account.service !== false ||
      origin.scheduleId !== undefined || !origin.sessionId ||
      !["direct", "local_ipc", "relay", "hub"].includes(origin.transport)) return null;
  if (origin.agentId !== undefined && !origin.agentId) return null;
  return canonical([account.id, origin.agentId ?? null]);
}

export function approval(host, item, response) {
  return {
    scope: host.scope, build: host.build, deployment: host.serverId, entry: "respond_to_permission",
    principal: principal(host.caller), generation: host.generation, policy: host.policy,
    target: item.agentId, operation: "approve",
    params: { session: host.caller.origin.sessionId, item: structuredClone(item), response },
  };
}

async function permitted(host, item, toolName) {
  const { caller, catalog, agentStorage, authorization } = host;
  const tool = catalog.getTool(toolName);
  if (host.facts.authorized !== true || !principal(caller) || !tool || item.scope !== host.scope || item.serverId !== host.serverId) return false;
  const target = await agentStorage.get(item.agentId);
  if (!target || target.archivedAt || target.internal || target.workspaceId !== item.workspaceId ||
      target.createdAt !== item.createdAt) return false;
  if (caller.origin.agentId !== undefined) {
    const lineage = createAgentCallerPolicy({ ...host, callerAgentId: caller.origin.agentId });
    if (!await lineage.isDescendant({ agentId: target.id })) return false;
  }
  return authorization.allowsLocation(target) && authorization.allowsPermission(tool.permission) &&
    caller.account.permissions.includes(tool.permission);
}

export async function visible(host, items) {
  const result = [];
  for (const item of items) {
    if (await permitted(host, item, "list_pending_permissions")) result.push(item);
  }
  return result;
}

export async function answer(host, store, item, response, evidence) {
  if (!["allow", "deny"].includes(response)) throw new TypeError("Invalid answer");
  const request = approval(host, item, response);
  if (!request.principal || request.principal !== request.params.item.assignee ||
      !await permitted(host, request.params.item, request.entry) ||
      canonical(request) !== canonical(approval(host, item, response)) ||
      decidePart({ kind: "capability", request, evidence }).kind !== "allowed") {
    throw new Error("Permission denied");
  }
  const id = canonical(request.params.item);
  return store.apply({
    schema: 2, id, scope: request.scope, actor: request.principal, fact: { kind: "resolve", id, body: response },
  }, {
    ...host.facts, mode: "L2", namespace: "paseo.permission", principal: request.principal,
    instance: request.params.session, policy: host.policy,
  });
}
