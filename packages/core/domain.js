/** @import {Action, Decision, Fact, Id, Mail, Task} from "../agentkernel/coordination.js" */
/** @import {Advice, Domain, DomainDecision, DomainEvent, Facts, Part} from "../agentkernel/domain.js" */
import { choose, deliveryRoute, id, terminal } from "./graph.js";
import { initialSnapshot, managedPlan } from "./plan.js";
import { canonical, decodeEvent } from "./wire.js";
import { active, checkAccess } from "./membership.js";
import { prepareSubscriptions, recordCompletions, mayNotify } from "./subscriptions.js";
import { updateInbox } from "./inbox.js";
import { prepareBroadcasts } from "./broadcast.js";
import { authorizeApproval, updateApproval } from "./approval.js";
import { replayResult } from "./reports.js";

/** @param {Id} scope @param {number} [generation] @returns {Domain} */
export function createDomain(scope, generation = 1) {
  if (!Number.isSafeInteger(generation) || generation < 1) throw new RangeError("Invalid generation");
  return { schema: 2, generation, graph: initialSnapshot(scope),
    endpoints: [], owners: [], recipients: [], gates: [], holds: [], plans: [], reviews: [], instances: [], receipts: [] };
}

/** @param {Id} task @param {Pick<Domain, "gates" | "holds">} state */
function held(task, state) {
  return state.gates.some(g => g.task === task && g.answer === undefined) ||
    state.holds.some(h => h.task === task);
}

/** @param {Part} input @returns {Advice} */
export function decidePart(input) {
  if (input.kind === "capability") {
    const { request, evidence } = input;
    if (!evidence || canonical(request) !== canonical(evidence.request)) return { kind: "unknown" };
    for (const field of [request.scope, request.build, request.deployment, request.entry,
      request.principal, request.target, request.policy]) id(field);
    if (!Number.isSafeInteger(request.generation) || request.generation < 0 ||
        !["view", "request", "approve"].includes(request.operation) || !Object.hasOwn(request, "params")) {
      throw new TypeError("Invalid invocation");
    }
    return evidence.allowed === true ? { kind: "allowed" } : { kind: "denied" };
  }
  if (input.kind === "selection") {
    if (!Number.isSafeInteger(input.capacity) || input.capacity < 0) throw new RangeError("Invalid capacity");
    const { selected } = choose(input.tasks, input.attempts, {
      admission: "kernel", targets: input.targets, capacity: input.capacity, nowMs: 0,
      eligible: input.tasks.map(t => t.id),
    }, input, undefined, () => {});
    return selected ? { kind: "select", task: selected.id } : { kind: "wait" };
  }
  if (input.kind === "delivery") {
    if (input.message.kind === "answer" &&
        (typeof input.message.replyTo !== "string" || !input.message.replyTo.trim())) return { kind: "unknown" };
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
  if (ctx.capability) {
    const { request, evidence } = ctx.capability;
    if (fact.kind !== "submit" || request.scope !== event.scope || request.principal !== actor ||
        request.operation !== "request" || request.target !== fact.to || request.policy !== ctx.policy ||
        request.generation !== (ctx.memberGeneration ?? ctx.generation) ||
        decidePart({ kind: "capability", request, evidence }).kind !== "allowed") {
      throw new Error("Invocation denied");
    }
  }
  if (!ctx.roster) {
    if (state.rosterRevision !== undefined) throw new Error("Missing roster");
    return;
  }
  if (ctx.roster.scope !== event.scope || ctx.roster.revision < (state.rosterRevision ?? 0) ||
      ctx.nowMs < ctx.roster.updatedAtMs) throw new Error("Stale or unrelated roster");
  if (actor === "@host") return;
  const current = active(ctx.roster, actor);
  if (!current || current.visibility !== "managed" || current.instance !== ctx.instance ||
      current.generation !== ctx.memberGeneration) throw new Error("Inactive member");
  const member = { scope: event.scope, actor, instance: ctx.instance, generation: current.generation };
  if (fact.kind === "post" && fact.mail.kind === "answer" &&
      !checkAccess(ctx.roster, { ...member, action: "answer", target: fact.mail.to })) {
    throw new Error("Answer denied");
  }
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
  const payload = canonical([fact, ctx.capability?.request ?? null]);
  const decisionId = canonical([key, ctx.generation, ctx.policy, expectedRevision]);
  /** @param {"conflict" | "stale" | "duplicate"} outcome @param {string} [original] @returns {DomainDecision} */
  function unchanged(outcome, original = decisionId) {
    return { expectedRevision, next: state, outcome, decisionId: original, actions: [],
      reasons: [{ subject: event.id, code: outcome }] };
  }
  const next = { ...state };
  if (ctx.roster) next.rosterRevision = ctx.roster.revision;
  const tasks = new Map(state.graph.tasks.map(t => [t.id, t]));
  const task = "task" in fact ? tasks.get(fact.task) : undefined;
  if (fact.kind === "dependencies" && (!task || task.owner !== actor || task.epoch !== fact.epoch)) {
    return unchanged("stale");
  }
  if (ctx.roster && task && "epoch" in fact &&
      !state.owners.some(o => o.task === task.id && o.epoch === task.epoch &&
        o.generation === ctx.memberGeneration && task.owner === actor)) return unchanged("stale");
  const question = fact.kind === "post" && fact.mail.kind === "question" ? fact.mail : undefined;
  const source = "attempt" in fact && fact.kind !== "stopped" ? fact : question;
  if (source) {
    const grant = "grant" in source ? source.grant :
      state.graph.attempts.find(a => a.id === source.attempt)?.grant;
    const turn = state.instances.find(t => t.attempt === source.attempt && t.grant === grant);
    if (!turn || ctx.instance !== turn.instance || turn.generation !== ctx.memberGeneration ||
        !Object.hasOwn(ctx.targets, actor) ||
        ctx.targets[actor].instance !== turn.instance) return unchanged("stale");
  }
  if (ctx.roster && fact.kind === "post" && fact.mail.kind === "answer") {
    const { replyTo } = fact.mail;
    if (!state.recipients.some(r => r.message === replyTo && r.to === actor &&
        r.generation === ctx.memberGeneration)) return unchanged("stale");
  }
  if (fact.kind === "approval") authorizeApproval(state, event, ctx);
  const prior = state.receipts.find(r => r.key === key);
  if (prior) {
    if (prior.instance !== ctx.instance || prior.memberGeneration !== ctx.memberGeneration) return unchanged("stale");
    return unchanged(replayResult(prior.payload, payload), prior.decisionId);
  }
  /** @type {Action[]} */
  const actions = [];
  /** @type {Decision["reasons"][number][]} */
  const reasons = [];
  /** @returns {DomainDecision} */
  function applied() {
    next.receipts = [...state.receipts, { key, payload, decisionId, revision: next.graph.revision,
      instance: ctx.instance, ...(ctx.memberGeneration !== undefined && { memberGeneration: ctx.memberGeneration }) }];
    return { next, expectedRevision, outcome: "applied", decisionId, actions, reasons };
  }
  if (fact.kind === "inbox" || fact.kind === "approval") {
    if (fact.kind === "inbox") {
      const update = updateInbox(state, event, ctx);
      if (typeof update === "string") return unchanged(update);
      next.inbox = update;
    } else {
      const update = updateApproval(state, event, ctx);
      if (typeof update === "string") return unchanged(update);
      next.approvals = update;
    }
    next.graph = { ...state.graph, revision: expectedRevision + 1 };
    if (state.subscriptions) next.subscriptions = { ...state.subscriptions, boundary: next.graph.revision };
    return applied();
  }
  /** @type {Fact} */
  let change;
  switch (fact.kind) {
    case "broadcast":
    case "subscribe":
    case "unsubscribe":
      change = { kind: "tick" };
      break;
    case "submit":
      next.plans = [...state.plans, { task: fact.task, version: fact.version ?? "1",
        ...(ctx.capability && { invocation: structuredClone(ctx.capability.request) }),
        requires: fact.requires ?? [], ...(fact.displayParent && { displayParent: fact.displayParent }) }];
      change = fact;
      break;
    case "retry": {
      const { notBeforeMs } = fact;
      const original = state.plans.find(p => p.task === fact.task);
      if (notBeforeMs !== undefined || original?.notBeforeMs !== undefined) {
        /** @type {Domain["plans"][number]} */
        const plan = original ? { ...original } : { task: fact.task, requires: [], version: "1" };
        if (notBeforeMs === undefined) delete plan.notBeforeMs;
        else plan.notBeforeMs = notBeforeMs;
        next.plans = original ? state.plans.map(p => p === original ? plan : p) : [...state.plans, plan];
      }
      change = fact;
      break;
    }
    case "dependencies": {
      const version = state.plans.find(p => p.task === fact.task)?.version ?? "1";
      if (!task || fact.revision !== expectedRevision || version !== fact.version ||
          !["ready", "blocked"].includes(task.status) || state.graph.attempts.some(a => a.task === fact.task)) {
        return unchanged("stale");
      }
      const after = new Set(task.after);
      if (fact.remove.some(key => !after.has(key)) || fact.add.some(key => after.has(key))) {
        return unchanged("conflict");
      }
      for (const key of fact.remove) after.delete(key);
      const edited = { ...task, after: [...after, ...fact.add] };
      next.graph = { ...state.graph, tasks: state.graph.tasks.map(t => t === task ? edited : t) };
      change = { kind: "tick" };
      break;
    }
    case "resolve": {
      const gate = state.gates.find(g => g.id === fact.id);
      if (!gate || gate.to !== actor) throw new Error("Not an assigned gate");
      if (gate.recipientGeneration !== ctx.memberGeneration) return unchanged("stale");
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
        const member = ctx.roster && active(ctx.roster, fact.to);
        if (ctx.roster && member?.visibility !== "managed") throw new Error("Invalid gate recipient");
        next.gates = [...state.gates, { task: task.id, id: fact.id, to: fact.to,
          ...(member && { recipientGeneration: member.generation }) }];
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

  Object.assign(next, prepareBroadcasts(next, event, ctx));
  Object.assign(next, prepareSubscriptions(next, event, ctx));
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

  /** @param {Mail} mail @param {Task} [work] @returns {boolean | "defer"} */
  function canReceive(mail, work) {
    if (!ctx.roster) return true;
    const member = active(ctx.roster, mail.to);
    if (member?.visibility !== "managed") return false;
    const endpoint = Object.hasOwn(ctx.targets, mail.to) && ctx.targets[mail.to];
    const bound = next.recipients.find(r => r.message === mail.id && r.to === mail.to);
    if (bound && member.generation !== bound.generation) return false;
    if (endpoint && endpoint.instance !== member.instance) return "defer";
    if (!mayNotify(next, mail.id, ctx)) return false;
    if (!work) return true;
    const owner = next.owners.find(o => o.task === work.id && o.epoch === work.epoch);
    if (mail.to === work.owner && owner && owner.generation !== member.generation) return false;
    return mail.to !== work.target || !owner || owner.targetGeneration === member.generation;
  }

  const budget = fact.kind === "tick" ? Math.max(1, Math.min(ctx.capacity, state.graph.tasks.length)) : 1;
  for (let step = 0; step < budget; step++) {
    const eligible = fact.kind === "tick" ? next.graph.tasks.filter(t => canStart(t, next, ctx)).map(t => t.id) : [];
    const decision = managedPlan(next.graph, {
      schema: 1, scope, actor: change === fact ? actor : "@host",
      id: canonical([decisionId, step]), fact: change,
    }, { admission: "kernel", capacity: ctx.capacity, targets: ctx.targets, nowMs: ctx.nowMs, eligible },
    blocked, canReceive);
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
      const member = ctx.roster && active(ctx.roster, intent.target);
      next.instances = [...next.instances, { attempt: intent.attempt, grant: intent.grant, instance,
        ...(member && { generation: member.generation }) }];
      started = true;
    }
    if (!started) break;
  }
  Object.assign(next, recordCompletions(state, next, event, ctx));
  if (ctx.roster) bindRecipients(next, ctx.roster);
  const previous = new Map(state.endpoints.map(e => [e.action, e]));
  next.endpoints = next.graph.pending.map(({ id: action, intent }) => {
    const bound = previous.get(action);
    if (bound) return bound;
    if (intent.kind === "inspect") {
      const original = previous.get(intent.original);
      if (!original) throw new Error("Missing original endpoint");
      return { ...original, action };
    }
    const member = ctx.roster && active(ctx.roster, intent.target);
    const instance = ctx.targets[intent.target]?.instance;
    id(instance, "endpoint instance");
    return { action, instance, ...(member && { generation: member.generation }) };
  });
  return applied();
}

/** @param {Domain} next @param {NonNullable<Facts["roster"]>} roster */
function bindRecipients(next, roster) {
  const owners = [...next.owners];
  const recipients = [...next.recipients];
  for (const task of next.graph.tasks) {
    if (owners.some(o => o.task === task.id && o.epoch === task.epoch)) continue;
    const owner = active(roster, task.owner);
    const target = active(roster, task.target);
    if (!owner || !target) throw new Error("Unknown task member");
    owners.push({ task: task.id, epoch: task.epoch, generation: owner.generation,
      targetGeneration: target.generation });
  }
  for (const m of next.graph.mail) {
    if (m.delivery === "suppressed" || recipients.some(r => r.message === m.id && r.to === m.to)) continue;
    const member = active(roster, m.to);
    if (member?.visibility !== "managed") throw new Error("Invalid question recipient");
    recipients.push({ message: m.id, to: m.to, generation: member.generation });
  }
  next.owners = owners;
  next.recipients = recipients;
}

/** @param {Task} task @param {Domain} state @param {Facts} ctx */
function canStart(task, state, ctx) {
  if (task.notice && !mayNotify(state, task.notice, ctx)) return false;
  if (!Object.hasOwn(ctx.targets, task.target)) return false;
  const plan = state.plans.find(p => p.task === task.id);
  if (plan?.notBeforeMs !== undefined && ctx.nowMs < plan.notBeforeMs) return false;
  const request = plan?.invocation;
  if (request) {
    if (request.policy !== ctx.policy || request.principal !== task.owner) return false;
    const grants = ctx.grants?.filter(e => canonical(e.request) === canonical(request));
    if (grants?.length !== 1 || grants[0].allowed !== true) return false;
  }
  const roster = ctx.roster;
  if (!roster) return true;
  const owner = active(roster, task.owner);
  const target = active(roster, task.target);
  const binding = state.owners.find(o => o.task === task.id && o.epoch === task.epoch);
  return !!owner && !!target && target.instance === ctx.targets[task.target].instance &&
    binding?.generation === owner.generation && binding.targetGeneration === target.generation &&
    checkAccess(roster, { scope: roster.scope, actor: owner.id, instance: owner.instance,
      generation: owner.generation, action: "delegate", target: task.target });
}

/** @param {Domain} domain @param {Action} action @param {Facts} ctx */
export function canClaim(domain, action, ctx) {
  if (ctx.authorized !== true || ctx.generation !== domain.generation || ctx.principal !== "@host" ||
      action.state !== "ready" || !Number.isSafeInteger(ctx.nowMs) || ctx.nowMs < 0) return false;
  if (domain.rosterRevision !== undefined && (!ctx.roster || ctx.roster.scope !== domain.graph.scope ||
      ctx.roster.revision < domain.rosterRevision || ctx.roster.updatedAtMs > ctx.nowMs)) return false;
  const { intent, guard } = action;
  const target = Object.hasOwn(ctx.targets, intent.target) && ctx.targets[intent.target];
  if (!target || target.state === "offline") return false;
  const endpoint = domain.endpoints.find(e => e.action === action.id);
  if (!endpoint || endpoint.instance !== target.instance) return false;
  const member = ctx.roster && active(ctx.roster, intent.target);
  if (ctx.roster && (!member || member.instance !== target.instance ||
      member.generation !== endpoint.generation)) return false;
  const { attempts, tasks, mail } = domain.graph;
  const task = guard && tasks.find(t => t.id === guard.task);
  if (guard && (!task || task.epoch !== guard.epoch || (guard.attempt && task.current !== guard.attempt))) return false;
  if (intent.kind === "inspect") return target.caps.lookup;
  if (intent.kind === "deliver") {
    if (!mayNotify(domain, intent.message, ctx)) return false;
    const m = mail.find(m => m.id === intent.message);
    if (!m || m.to !== intent.target || m.delivery !== "pending" || target.state === "held" ||
        !target.caps.routes.includes(intent.route)) return false;
    if (ctx.roster) {
      const recipient = active(ctx.roster, m.to);
      if (!recipient || recipient.instance !== target.instance ||
          !domain.recipients.some(r => r.message === m.id && r.to === m.to &&
            r.generation === recipient.generation)) return false;
    }
    if (action.redeliveryUntilMs !== undefined &&
        (!target.caps.dedup || ctx.nowMs >= action.redeliveryUntilMs)) return false;
    return intent.route === "queue" || (intent.route === "wake" ? target.state === "idle" : target.state === "busy");
  }
  const attempt = attempts.find(a => a.id === intent.attempt);
  if (!attempt || !task || attempt.task !== task.id || task.target !== intent.target ||
      !domain.instances.some(t => t.attempt === attempt.id && t.grant === attempt.turnGrant &&
        t.instance === target.instance && t.generation === member?.generation)) return false;
  if (intent.kind === "cancel") return attempt.stopRequested && target.caps.cancel;
  if (intent.messageIds.some(message => !mayNotify(domain, message, ctx))) return false;
  return !attempt.stopRequested && attempt.phase === "dispatching" && attempt.grant === intent.grant &&
    target.state === "idle" && canStart(task, domain, ctx) && Number.isSafeInteger(ctx.capacity) &&
    attempts.filter(a => a.grant).length <= ctx.capacity;
}
