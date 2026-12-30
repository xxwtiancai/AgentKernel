/** @import { LineageDispatch, LineageResource, LineageSnapshot, FollowUpAuthority, FollowUpRequest, FollowUpPlan } from "../agentkernel/lineage.js" */
import { get, id, uniqueIds } from "./graph.js";

// Adapted from Orca 8a238481, worker-follow-up-plan.ts. See licenses/orca-MIT.txt.
const followUps = new Set(["status", "dispatch", "handoff"]);
const messageTypes = new Set([...followUps, "worker_done", "merge_ready", "escalation", "decision_gate", "question", "heartbeat"]);
const statuses = new Set(["pending", "dispatched", "completed", "failed", "circuit_broken"]);

/** @param {LineageDispatch} row */
function active(row) {
  return row.status === "pending" || row.status === "dispatched";
}

/** @param {LineageSnapshot} snapshot */
function index(snapshot) {
  /** @type {Map<string, LineageDispatch>} */
  const dispatches = new Map();
  /** @type {Map<string, string>} */
  const successors = new Map();
  /** @type {Map<string, LineageResource>} */
  const owned = new Map();
  /** @type {Map<string, LineageResource>} */
  const former = new Map();
  /** @type {Map<string, string>} */
  const origins = new Map();
  if (!Array.isArray(snapshot.dispatches) || !Array.isArray(snapshot.resources)) {
    throw new TypeError("Expected dispatch and resource facts");
  }
  for (const row of snapshot.dispatches) {
    id(row.id);
    if (!statuses.has(row.status) || typeof row.worker !== "boolean" || typeof row.federated !== "boolean") {
      throw new TypeError("Invalid dispatch");
    }
    if (dispatches.has(row.id)) return;
    dispatches.set(row.id, row);
    if (row.previous !== null) {
      id(row.previous);
      if (successors.has(row.previous)) return;
      successors.set(row.previous, row.id);
    }
  }
  const resources = new Set();
  for (const resource of snapshot.resources) {
    id(resource.id);
    id(resource.origin);
    id(resource.owner);
    if (!Array.isArray(resource.former)) throw new TypeError("Expected former assignments");
    if (resources.has(resource.id) || owned.has(resource.owner) || origins.has(resource.origin) ||
        !dispatches.has(resource.origin) || !dispatches.has(resource.owner)) return;
    resources.add(resource.id);
    origins.set(resource.origin, resource.owner);
    owned.set(resource.owner, resource);
    for (const previous of resource.former) {
      id(previous);
      if (!dispatches.has(previous) || former.has(previous) || previous === resource.owner) return;
      former.set(previous, resource);
    }
  }
  /** @param {string} key */
  const resourceOf = key => owned.get(key) ?? former.get(key);

  // A transfer can skip several explicit follow-ups. Walk backward from each
  // endpoint to verify that every transfer's owner lies on the same path.
  /** @type {Map<string, string[]>} */
  const incoming = new Map();
  /** @type {{ key: string, exit: boolean }[]} */
  const stack = [];
  for (const row of dispatches.values()) {
    if (row.previous !== null && !dispatches.has(row.previous)) return;
    if (!successors.has(row.id)) {
      // Only empty failed tails can carry a transfer past the explicit chain.
      let source = row;
      while (!resourceOf(source.id) && source.status === "failed" && !source.worker && source.previous !== null) {
        const prior = dispatches.get(source.previous);
        if (!prior) return;
        source = prior;
      }
      const owner = resourceOf(source.id)?.owner;
      if (owner && owner !== source.id) successors.set(row.id, owner);
    }
    const next = successors.get(row.id);
    if (next) {
      const list = incoming.get(next) ?? [];
      list.push(row.id);
      incoming.set(next, list);
    } else stack.push({ key: row.id, exit: false });
  }
  const path = new Set();
  let reached = 0;
  while (stack.length) {
    const frame = stack.pop();
    if (!frame) break;
    const { key, exit } = frame;
    if (exit) {
      path.delete(key);
      continue;
    }
    path.add(key);
    const current = origins.get(key);
    const transferred = former.get(key)?.owner;
    if ((current && !path.has(current)) || (transferred && !path.has(transferred))) return;
    reached++;
    stack.push({ key, exit: true });
    for (const prior of incoming.get(key) ?? []) stack.push({ key: prior, exit: false });
  }
  if (reached !== dispatches.size) return;
  return { dispatches, successors, resourceOf };
}

/** @param {LineageSnapshot} snapshot @param {FollowUpRequest} request
 * @param {FollowUpAuthority} authority @returns {FollowUpPlan} */
export function planFollowUp(snapshot, request, authority) {
  id(request.dispatch);
  if (!messageTypes.has(request.type)) throw new TypeError("Invalid message type");
  for (const version of [snapshot, authority]) {
    id(version.scope);
    if (!Number.isSafeInteger(version.revision) || version.revision < 0 ||
        !Number.isSafeInteger(version.epoch) || version.epoch < 0) throw new TypeError("Invalid lineage version");
  }
  if (snapshot.scope !== authority.scope || snapshot.revision !== authority.revision || snapshot.epoch !== authority.epoch) {
    return { kind: "unknown", reason: "stale" };
  }
  if (snapshot.complete !== true) return { kind: "unknown", reason: "incomplete" };
  uniqueIds(authority.allowedDispatches);
  const allowed = new Set(authority.allowedDispatches);
  if (!allowed.has(request.dispatch)) return { kind: "unknown", reason: "denied" };
  const facts = index(snapshot);
  if (!facts) return { kind: "unknown", reason: "invalid" };
  const { dispatches, successors, resourceOf } = facts;
  const addressed = dispatches.get(request.dispatch);
  if (!addressed) return { kind: "unknown", reason: "missing" };
  if (active(addressed)) return { kind: "mailbox", dispatch: addressed.id };

  let resource = resourceOf(addressed.id);
  for (let back = addressed; !resource && back.previous !== null;) {
    back = get(dispatches, back.previous);
    resource = resourceOf(back.id);
  }
  let latest = addressed;
  for (let next = successors.get(latest.id); next; next = successors.get(latest.id)) {
    latest = get(dispatches, next);
    resource = resourceOf(latest.id) ?? resource;
  }
  const dispatch = latest.id;
  if (!allowed.has(dispatch)) return { kind: "unknown", reason: "denied" };
  if (active(latest)) return { kind: "steer", dispatch };
  if (!followUps.has(request.type) || latest.federated || !get(dispatches, resource?.origin ?? dispatch).worker) {
    return { kind: dispatch === addressed.id ? "mailbox" : "steer", dispatch };
  }
  if (!resource) return { kind: "start", dispatch };
  if (!allowed.has(resource.origin) || !allowed.has(resource.owner)) return { kind: "unknown", reason: "denied" };
  return { kind: "start", dispatch, resource: resource.id };
}
