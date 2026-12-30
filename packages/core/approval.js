/** @import { Domain, DomainEvent, Facts } from "../agentkernel/domain.js" */
/** @import { Approval, ApprovalRecord, ApprovalRequest } from "../agentkernel/approval.js" */
/** @import { Identity, Roster } from "../agentkernel/membership.js" */
import { active, checkAccess } from "./membership.js";
import { canonical } from "./wire.js";

/** @returns {never} */
function denied() {
  throw new Error("Unverified approval authority");
}

/** @param {Roster} roster @param {string} actor @returns {Identity} */
function identity(roster, actor) {
  const member = active(roster, actor);
  if (member?.visibility !== "managed") return denied();
  return { scope: roster.scope, actor, instance: member.instance, generation: member.generation };
}

/** @param {Domain} state @param {ApprovalRequest} request @param {Identity} subject @param {Facts} ctx */
function liveCall(state, request, subject, ctx) {
  const { call } = request;
  const task = state.graph.tasks.find(t => t.id === call.task);
  const turn = state.graph.attempts.find(t => t.id === call.attempt);
  const plan = state.plans.find(p => p.task === call.task);
  const binding = state.instances.find(i => i.attempt === call.attempt && i.grant === call.grant);
  return task?.target === subject.actor && task.current === call.attempt && task.status === "active" &&
    (plan?.version ?? "1") === call.version && turn?.task === task.id && turn.phase === "running" &&
    !turn.stopRequested && turn.grant === call.grant && binding?.instance === subject.instance &&
    binding.generation === subject.generation && Object.hasOwn(ctx.targets, subject.actor) &&
    ctx.targets[subject.actor].instance === subject.instance;
}

// This runs before command deduplication. A cached permission cannot outlive the signed-in principal.
/** @param {Domain} state @param {DomainEvent} event @param {Facts} ctx */
export function authorizeApproval(state, event, ctx) {
  const { roster, approval: proof } = ctx;
  if (event.fact.kind !== "approval" || !roster || proof?.allowed !== true) return denied();
  const { actor, fact: { command } } = event;
  if (proof.scope !== event.scope || proof.policy !== ctx.policy || proof.namespace !== ctx.namespace ||
      proof.principal !== actor || proof.instance !== ctx.instance || proof.generation !== ctx.generation ||
      proof.memberGeneration !== ctx.memberGeneration || typeof proof.basis !== "string" || !proof.basis.trim() ||
      !Number.isSafeInteger(proof.validUntilMs) || proof.validUntilMs <= ctx.nowMs ||
      canonical(proof.command) !== canonical(command)) return denied();

  const existing = state.approvals?.find(row => row.request.id === command.id);
  const request = command.kind === "request" ? command : existing?.request;
  if (!request || canonical(proof.request) !== canonical(request)) return denied();
  if (actor === "@host") {
    if (proof.source !== "host" || !["withdraw", "expire"].includes(command.kind)) return denied();
    return;
  }
  const subject = existing?.subject ?? identity(roster, actor);
  const reviewer = existing?.reviewer ?? identity(roster, request.to);
  const worker = actor === subject.actor;
  if (worker) {
    if (proof.source !== "worker" || !["request", "consume", "withdraw"].includes(command.kind) ||
        canonical(identity(roster, actor)) !== canonical(subject)) return denied();
  } else {
    if (actor !== reviewer.actor || proof.source !== "human" ||
        !["allow", "deny", "withdraw"].includes(command.kind) ||
        canonical(identity(roster, actor)) !== canonical(reviewer)) return denied();
  }
  if (command.kind === "withdraw") return;
  if (subject.actor === reviewer.actor || active(roster, reviewer.actor)?.kind !== "user" ||
      !checkAccess(roster, { ...reviewer, target: subject.actor, action: "answer" }) ||
      !checkAccess(roster, { ...subject, target: subject.actor, action: "report" }) ||
      !liveCall(state, request, subject, ctx) ||
      (existing && (existing.opened.policy !== ctx.policy || existing.generation !== ctx.generation)) ||
      (command.kind === "consume" && canonical(command.call) !== canonical(request.call))) {
    return denied();
  }
}

/** @param {Domain} state @param {DomainEvent} event @param {Facts} ctx
 * @returns {readonly Approval[] | "duplicate" | "stale" | "conflict"} */
export function updateApproval(state, event, ctx) {
  const { approval: proof, roster, nowMs } = ctx;
  if (event.fact.kind !== "approval" || !proof || !roster) return denied();
  const { command } = event.fact;
  const rows = state.approvals ?? [];
  const old = rows.find(row => row.request.id === command.id);
  /** @type {ApprovalRecord} */
  const record = { actor: event.actor, event: event.id, namespace: ctx.namespace, instance: ctx.instance,
    ...(ctx.memberGeneration !== undefined && { memberGeneration: ctx.memberGeneration }),
    source: proof.source, policy: ctx.policy, basis: proof.basis, atMs: nowMs };
  if (command.kind === "request") {
    if (old) return canonical(old.request) === canonical(command) ? "duplicate" : "conflict";
    if (command.untilMs <= nowMs) return "stale";
    if (rows.some(r => r.subject.actor === event.actor && r.request.call.invocation === command.call.invocation)) {
      return "conflict";
    }
    return [...rows, { request: command, subject: identity(roster, event.actor),
      reviewer: identity(roster, command.to), generation: ctx.generation, opened: record, status: "pending" }];
  }
  if (!old || nowMs < old.opened.atMs) return "stale";
  const until = old.status === "allowed" ? old.effective.untilMs : old.request.untilMs;
  if (old.status !== "pending" && old.status !== "allowed") {
    if (old.status === "denied" && command.kind === "allow") return "conflict";
    return "stale";
  }
  if (old.status === "allowed" && nowMs < old.decision.atMs) return "stale";
  /** @type {Approval} */
  let next;
  if (command.kind === "withdraw") {
    next = { ...old, status: "withdrawn", closed: record };
  } else if (command.kind === "expire") {
    if (nowMs < until) return "stale";
    next = { ...old, status: "expired", closed: record };
  } else if (nowMs >= until) return "stale";
  else if (command.kind === "consume") {
    if (old.status !== "allowed") return "stale";
    next = { ...old, status: "consumed", use: record };
  } else if (old.status !== "pending") return "conflict";
  else if (command.kind === "deny") {
    next = { ...old, status: "denied", decision: record };
  } else if (command.kind === "allow") {
    const untilMs = Math.min(command.untilMs, proof.validUntilMs, until);
    if (untilMs <= nowMs) return "stale";
    next = { ...old, status: "allowed", decision: record, effective: { duration: "once", untilMs } };
  } else return denied();
  return rows.map(row => row === old ? next : row);
}
