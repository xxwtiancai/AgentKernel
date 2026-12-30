/** @import {AccessRequest, Identity, Member, MembershipAction, Roster, RosterAuthority, RosterOperation, SessionLease} from "../agentkernel/membership.js" */
import { id, uniqueIds } from "./graph.js";

/** @param {"denied" | "conflict" | "stale"} code */
function refusal(code) {
  return Object.assign(new Error("Roster update " + code), { code });
}

/** @param {number} n */
function ordinal(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("Invalid generation, revision or time");
}

/** @param {string} scope @returns {Roster} */
export function createRoster(scope) {
  id(scope, "scope");
  return { scope, revision: 0, updatedAtMs: 0, members: [], leases: [] };
}

/** @param {Roster} roster @param {string} name */
export function active(roster, name) {
  return roster.members.find(m => m.id === name && m.leftAtRevision === undefined);
}

/** @param {Roster} roster @param {Identity} identity */
function principal(roster, identity) {
  if (identity.scope !== roster.scope) return;
  const member = active(roster, identity.actor);
  if (member && member.instance === identity.instance && member.generation === identity.generation) return member;
}

/** @param {Member | undefined} actor @param {Member | undefined} target @param {MembershipAction} action */
function permits(actor, target, action) {
  if (!actor || actor.visibility !== "managed" || !target || target.visibility === "hidden") return false;
  if (target.visibility === "observe" && action !== "observe") return false;
  if (action === "report" && target.id !== actor.id) return false;
  return actor.permissions.some(p =>
    p.action === action && p.target === target.id && p.generation === target.generation);
}

/** @param {Roster} roster @param {AccessRequest} request */
export function checkAccess(roster, request) {
  const actor = principal(roster, request);
  if (!permits(actor, active(roster, request.target), request.action)) return false;
  if (request.action !== "control") return true;
  return Number.isSafeInteger(request.nowMs) && request.nowMs >= roster.updatedAtMs &&
    roster.leases.some(l => l.target === request.target && l.actor === request.actor &&
      l.epoch === request.leaseEpoch && request.nowMs < l.untilMs);
}

/** @param {Roster} roster @param {Member} input @returns {Member} */
function register(roster, input) {
  const member = structuredClone(input);
  id(member.id, "member");
  id(member.instance, "instance");
  id(member.role, "role");
  ordinal(member.generation);
  if (member.id === "@host" || "leftAtRevision" in member ||
      !["managed", "observe", "hidden"].includes(member.visibility) ||
      (member.kind !== undefined && !["member", "session", "provider", "user", "background"].includes(member.kind))) {
    throw new TypeError("Invalid member");
  }
  if (member.capabilities !== undefined) uniqueIds(member.capabilities);
  if (member.profile !== undefined) id(member.profile, "profile");
  if (member.model !== undefined) id(member.model, "model");
  if (!Array.isArray(member.permissions)) throw new TypeError("Missing permissions");
  for (const p of member.permissions) {
    id(p.target, "permission target");
    ordinal(p.generation);
    if (!["observe", "delegate", "control", "answer", "report", "send"].includes(p.action)) {
      throw new TypeError("Unknown permission");
    }
  }
  if (active(roster, member.id)) throw refusal("conflict");
  if (roster.members.some(m => m.id === member.id && m.generation >= member.generation)) throw refusal("stale");
  if (member.manager !== undefined) {
    let manager = active(roster, member.manager);
    if (!manager) throw refusal("denied");
    while (manager?.manager !== undefined) {
      if (manager.manager === member.id) throw refusal("denied");
      manager = active(roster, manager.manager);
    }
  }
  return member;
}

/** @param {Roster} roster @param {RosterOperation} op @param {RosterAuthority} auth @returns {Roster} */
export function updateRoster(roster, op, auth) {
  if (auth.scope !== roster.scope) throw refusal("denied");
  ordinal(auth.nowMs);
  if (auth.revision !== roster.revision || auth.nowMs < roster.updatedAtMs) throw refusal("stale");
  const revision = roster.revision + 1;
  ordinal(revision);
  const next = { ...roster, revision, updatedAtMs: auth.nowMs };
  if (op.kind === "join" || op.kind === "leave") {
    if (auth.admin !== true) throw refusal("denied");
    if (op.kind === "join") return { ...next, members: [...roster.members, register(roster, op.member)] };
    const member = active(roster, op.id);
    if (!member) throw refusal("stale");
    return {
      ...next,
      members: roster.members.map(m => m === member ? { ...m, leftAtRevision: revision } : m),
      leases: roster.leases.filter(l => l.actor !== op.id && l.target !== op.id),
    };
  }
  if (!["claim", "renew", "handoff", "return", "revoke"].includes(op.kind)) {
    throw new TypeError("Unknown roster operation");
  }
  const lease = roster.leases.find(l => l.target === op.target);
  const others = roster.leases.filter(l => l.target !== op.target);
  if (op.kind === "revoke") {
    if (auth.admin !== true) throw refusal("denied");
    if (!lease || lease.epoch !== op.epoch) throw refusal("stale");
    return { ...next, leases: others };
  }
  const target = active(roster, op.target);
  if (auth.admin || !permits(principal(roster, auth), target, "control")) throw refusal("denied");
  if (op.kind === "claim" || op.kind === "renew") {
    ordinal(op.untilMs);
    if (op.untilMs <= auth.nowMs) throw new RangeError("Lease must expire in the future");
  }
  /** @type {SessionLease} */
  let granted;
  if (op.kind === "claim") {
    if (lease) throw refusal("conflict");
    granted = { target: op.target, actor: auth.actor, epoch: revision, untilMs: op.untilMs };
  } else {
    if (!lease || lease.epoch !== op.epoch || lease.actor !== auth.actor || lease.untilMs <= auth.nowMs) {
      throw refusal("stale");
    }
    if (op.kind === "return") return { ...next, leases: others };
    if (op.kind === "renew") {
      if (op.untilMs <= lease.untilMs) throw new RangeError("Renewal must extend the lease");
      granted = { ...lease, untilMs: op.untilMs };
    } else {
      if (!permits(active(roster, op.to), target, "control")) throw refusal("denied");
      granted = { ...lease, actor: op.to, epoch: revision };
    }
  }
  return { ...next, leases: [...others, granted] };
}
