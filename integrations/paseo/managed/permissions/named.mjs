import { canonical } from "agentkernel-scheduler/v2";
import { answer, approval, principal } from "./scope.mjs";

const sessions = new WeakMap();
const protectedTargets = new WeakMap();

export function withPermissionSession(caller, authorization) {
  if (caller) sessions.set(caller, authorization);
  return caller;
}

export function protectTarget(host, store, agentId, lookup) {
  const targets = protectedTargets.get(host.agentManager) ?? new Map();
  if (targets.has(agentId)) throw new Error("Target already protected");
  targets.set(agentId, { host, store, lookup });
  protectedTargets.set(host.agentManager, targets);
}

export async function checkNamedAnswer(manager, agentId, requestId, response, caller) {
  const target = protectedTargets.get(manager)?.get(agentId);
  if (!target) return;
  const authorization = sessions.get(caller);
  sessions.delete(caller);
  const mandate = target.lookup(requestId);
  if (!authorization || !mandate || caller.origin.agentId !== undefined ||
      principal(caller) !== mandate.item.assignee || mandate.item.agentId !== agentId ||
      mandate.item.id !== requestId || canonical(response) !== canonical(mandate.response) ||
      !manager.getPendingPermissions(agentId).some(p => p.id === requestId && p.kind === "plan")) {
    throw new Error("Named permission denied");
  }
  const host = { ...target.host, caller, authorization };
  const evidence = { request: approval(host, mandate.item, mandate.response.behavior), allowed: true };
  const decision = await answer(host, target.store, mandate.item, response.behavior, evidence);
  if (decision.outcome !== "applied") throw new Error("Named permission already decided");
}
