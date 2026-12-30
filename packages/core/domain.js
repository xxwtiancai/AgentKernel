/** @import {Action, Decision, Fact, Id, Task} from "../agentkernel/coordination.js" */
/** @import {Advice, Domain, DomainDecision, DomainEvent, Facts, Part} from "../agentkernel/domain.js" */
import { deliveryRoute, id, terminal } from "./graph.js";
import { initialSnapshot, managedPlan } from "./plan.js";
import { canonical, decodeEvent } from "./wire.js";
import { checkAccess } from "./membership.js";

/** @param {Id} scope @param {number} [generation] @returns {Domain} */
export function createDomain(scope, generation = 1) {
  if (!Number.isSafeInteger(generation) || generation < 1) throw new RangeError("Invalid generation");
  return { schema: 2, generation, graph: initialSnapshot(scope),
    gates: [], holds: [], plans: [], reviews: [], instances: [], receipts: [] };
}

/** @param {Id} task @param {Pick<Domain, "gates" | "holds">} state */
function held(task, state) {
  return state.gates.some(g => g.task === task && g.answer === undefined) ||
    state.holds.some(h => h.task === task);
}

/** @param {Part} input @returns {Advice} */
export function decidePart(input) {
  if (input.kind === "delivery") {
    const route = deliveryRoute(input.message, input.target);
    return route ? { kind: "deliver", route, target: input.message.to, message: input.message.id }
      : { kind: "wait" };
  }
  if (input.kind === "readiness") {
    const ready = !held(input.task, input) && input.dependencies.every(t => t.status === "succeeded");
    return { kind: ready ? "ready" : "wait" };
  }
  throw new TypeError("Unknown responsibility");
}

/** @param {Domain} state @param {DomainEvent} event @param {Facts} ctx */
function authorize(state, event, ctx) {
  id(ctx.namespace);
  id(ctx.instance);
  id(ctx.policy);
  if (state.schema !== 2 || state.graph.scope !== event.scope || ctx.principal !== event.actor ||
      ctx.authorized !== true || ctx.generation !== state.generation ||
      !["L2", "L3"].includes(ctx.mode)) throw new Error("Unauthorized command");
  if (!Number.isSafeInteger(ctx.nowMs) || ctx.nowMs < 0 ||
      !Number.isSafeInteger(ctx.capacity) || ctx.capacity < 0) throw new RangeError("Invalid clock or capacity");
  const { actor, fact } = event;
  if (!ctx.roster || actor === "@host") return;
  const member = { scope: event.scope, actor, instance: ctx.instance, generation: ctx.memberGeneration ?? 0 };
  const current = ctx.roster.members.find(m => m.id === actor && m.leftAtRevision === undefined);
  if (ctx.roster.scope !== event.scope || !current || current.instance !== ctx.instance ||
      current.generation !== member.generation) throw new Error("Inactive member");
  if (fact.kind === "submit" && !checkAccess(ctx.roster, { ...member, action: "delegate", target: fact.to })) {
    throw new Error("Delegation denied");
  }
  if (fact.kind === "park" || fact.kind === "report" || fact.kind === "verdict") {
    if (!checkAccess(ctx.roster, { ...member, action: "report", target: actor })) throw new Error("Report denied");
  }
}

/** @param {Domain} state @param {DomainEvent} input @param {Facts} ctx @returns {DomainDecision} */
export function decide(state, input, ctx) {
  const event = decodeEvent(input);
  authorize(state, event, ctx);
  const { scope, actor, fact } = event;
  const expectedRevision = state.graph.revision;
  const key = canonical([scope, ctx.namespace, actor, event.id]);
  const payload = canonical(fact);
  const decisionId = canonical([key, ctx.generation, ctx.policy, expectedRevision]);
  /** @param {"conflict" | "stale" | "duplicate"} outcome @param {string} [original] @returns {DomainDecision} */
  function unchanged(outcome, original = decisionId) {
    return { expectedRevision, next: state, outcome, decisionId: original, actions: [],
      reasons: [{ subject: event.id, code: outcome }] };
  }
  const prior = state.receipts.find(r => r.key === key);
  if (prior) return unchanged(prior.payload === payload ? "duplicate" : "conflict", prior.decisionId);

  const next = { ...state };
  const tasks = new Map(state.graph.tasks.map(t => [t.id, t]));
  const task = "task" in fact ? tasks.get(fact.task) : undefined;
  if ("attempt" in fact && fact.kind !== "stopped") {
    const turn = state.instances.find(t => t.attempt === fact.attempt && t.grant === fact.grant);
    if (!turn || ctx.instance !== turn.instance || !Object.hasOwn(ctx.targets, actor) ||
        ctx.targets[actor].instance !== turn.instance) return unchanged("stale");
  }
  /** @type {Fact} */
  let change;
  switch (fact.kind) {
    case "submit":
      next.plans = [...state.plans, { task: fact.task, version: fact.version ?? "1",
        requires: fact.requires ?? [], ...(fact.displayParent && { displayParent: fact.displayParent }) }];
      change = fact;
      break;
    case "resolve": {
      const gate = state.gates.find(g => g.id === fact.id);
      if (!gate || gate.to !== actor) throw new Error("Not an assigned gate");
      if (gate.answer !== undefined) return unchanged(gate.answer === fact.body ? "duplicate" : "conflict");
      const work = tasks.get(gate.task);
      if (!work || terminal(work) || work.status === "stopping") return unchanged("stale");
      next.gates = state.gates.map(g => g === gate ? { ...g, answer: fact.body } : g);
      change = { kind: "tick" };
      break;
    }
    case "gate":
    case "hold":
    case "unhold": {
      if (!task || task.owner !== actor || task.epoch !== fact.epoch ||
          !["blocked", "waiting", "ready"].includes(task.status)) return unchanged("stale");
      if (fact.kind === "gate") {
        if (state.gates.some(g => g.id === fact.id)) return unchanged("conflict");
        next.gates = [...state.gates, { task: task.id, id: fact.id, to: fact.to }];
      } else {
        const hold = state.holds.find(h => h.task === task.id && h.id === fact.id);
        if (fact.kind === "hold") {
          if (hold) return unchanged("duplicate");
          next.holds = [...state.holds, { task: task.id, id: fact.id }];
        } else {
          if (!hold) return unchanged("stale");
          next.holds = state.holds.filter(h => h !== hold);
        }
      }
      change = { kind: "tick" };
      break;
    }
    case "verdict": {
      const attempt = state.graph.attempts.find(a => a.id === fact.attempt);
      const plan = state.plans.find(p => p.task === fact.task);
      if (!task || task.current !== fact.attempt || task.target !== actor || task.status !== "succeeded" ||
          attempt?.turnGrant !== fact.grant || plan?.version !== fact.version) return unchanged("stale");
      const previous = state.reviews.find(v => v.attempt === fact.attempt);
      if (previous) return unchanged(previous.decision === fact.decision ? "duplicate" : "conflict");
      next.reviews = [...state.reviews, fact];
      change = { kind: "tick" };
      break;
    }
    default: change = fact;
  }

  /** @type {Action[]} */
  const actions = [];
  /** @type {Decision["reasons"][number][]} */
  const reasons = [];
  const plans = new Map(next.plans.map(p => [p.task, p]));
  /** @param {Task} item @param {(id: Id) => void} visit */
  function blocked(item, visit) {
    let wait = held(item.id, next);
    for (const dep of plans.get(item.id)?.requires ?? []) {
      visit(dep.task);
      const verdict = next.reviews.find(r => r.task === dep.task && r.version === dep.version);
      if (!verdict || (dep.condition === "approved" && verdict.decision !== "approve")) wait = true;
    }
    return wait;
  }

  const budget = fact.kind === "tick" ? Math.max(1, Math.min(ctx.capacity, state.graph.tasks.length)) : 1;
  for (let step = 0; step < budget; step++) {
    const eligible = fact.kind === "tick" ? next.graph.tasks.filter(t => canStart(t, ctx)).map(t => t.id) : [];
    const decision = managedPlan(next.graph, {
      schema: 1, scope, actor: change === fact ? actor : "@host",
      id: canonical([decisionId, step]), fact: change,
    }, { admission: "kernel", capacity: ctx.capacity, targets: ctx.targets, nowMs: ctx.nowMs, eligible }, blocked);
    for (const { code } of decision.reasons) {
      if (code === "stale" || code === "conflict" || code === "duplicate") return unchanged(code);
    }
    next.graph = decision.next;
    reasons.push(...decision.reasons);
    actions.push(...decision.actions);
    let started = false;
    for (const { intent } of decision.actions) {
      if (intent.kind !== "start" && intent.kind !== "resume") continue;
      const instance = ctx.targets[intent.target].instance;
      id(instance, "target instance");
      next.instances = [...next.instances, { attempt: intent.attempt, grant: intent.grant, instance }];
      started = true;
    }
    if (!started) break;
  }
  next.receipts = [...state.receipts, { key, payload, decisionId, revision: next.graph.revision }];
  return { next, expectedRevision, outcome: "applied", decisionId, actions, reasons };
}

/** @param {Task} task @param {Facts} ctx */
function canStart(task, ctx) {
  if (!Object.hasOwn(ctx.targets, task.target)) return false;
  const roster = ctx.roster;
  if (!roster) return true;
  const owner = roster.members.find(m => m.id === task.owner && m.leftAtRevision === undefined);
  const target = roster.members.find(m => m.id === task.target && m.leftAtRevision === undefined);
  return !!owner && !!target && target.instance === ctx.targets[task.target].instance &&
    checkAccess(roster, { scope: roster.scope, actor: owner.id, instance: owner.instance,
      generation: owner.generation, action: "delegate", target: task.target });
}
