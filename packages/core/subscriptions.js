/** @import {Domain, DomainEvent, Facts} from "../agentkernel/domain.js" */
/** @import {Mail, Task} from "../agentkernel/coordination.js" */
/** @import {Subscription, Completion, CompletionBatch} from "../agentkernel/subscriptions.js" */
import { deliveryRoute, terminal, uniqueIds } from "./graph.js";
import { active, checkAccess } from "./membership.js";
import { canonical } from "./wire.js";
import { mayDeliverCopy } from "./broadcast.js";

/** @param {Subscription} rule @param {Facts} ctx */
function permitted(rule, ctx) {
  const { roster } = ctx;
  const source = roster && active(roster, rule.source);
  return !!roster && rule.status !== "cancelled" && source?.visibility === "managed" &&
    source.generation === rule.sourceGeneration && source.instance === rule.sourceInstance &&
    checkAccess(roster, { ...rule.subscriber, action: "observe", target: rule.source });
}

/** @param {Domain["graph"]} graph @param {Completion} item */
function available(graph, item) {
  if (!item.message) return item.outcome === "cancelled";
  return graph.mail.some(m => m.id === item.message && m.kind === "result" &&
    m.task === item.task && m.attempt === item.attempt && m.delivery !== "suppressed");
}

/** @param {Domain} state @param {string} message @param {Facts} ctx */
export function mayNotify(state, message, ctx) {
  if (!mayDeliverCopy(state, message, ctx)) return false;
  const batch = state.subscriptions?.batches.find(b => b.id === message);
  if (!batch) return true;
  const rule = state.subscriptions?.rules.find(r => r.id === batch.subscription);
  if (!rule || batch.state !== "issued" || !permitted(rule, ctx) ||
      !batch.items.every(item => available(state.graph, item))) return false;
  const reader = rule.subscriber;
  return !Object.hasOwn(ctx.targets, reader.actor) || ctx.targets[reader.actor].instance === reader.instance;
}

/** @param {readonly Subscription[]} rules @param {DomainEvent} command @param {Facts} ctx
 * @returns {readonly Subscription[]} */
function update(rules, { actor, fact, scope }, ctx) {
  if (fact.kind !== "subscribe" && fact.kind !== "unsubscribe") return rules;
  const current = rules.find(rule => rule.id === fact.id);
  const recipient = ctx.roster && active(ctx.roster, actor);
  if (!recipient) throw new Error("A named subscriber is required");
  if (fact.kind === "unsubscribe") {
    if (!current || current.subscriber.actor !== actor || current.subscriber.instance !== ctx.instance ||
        current.subscriber.generation !== recipient.generation) throw new Error("Not the subscriber");
    return rules.map(rule => rule === current ? { ...rule, status: "cancelled" } : rule);
  }
  const source = ctx.roster && active(ctx.roster, fact.source);
  if (!source || actor === fact.source || current) throw new Error("Invalid subscription");
  uniqueIds(fact.outcomes);
  if (!fact.limit || !fact.outcomes.length) throw new RangeError("Empty subscription");
  const entry = {
    id: fact.id, mode: fact.mode, limit: fact.limit, outcomes: fact.outcomes, status: /** @type {const} */ ("active"),
    subscriber: { scope, actor, instance: ctx.instance, generation: recipient.generation },
    source: source.id, sourceGeneration: source.generation, sourceInstance: source.instance,
  };
  if (!permitted(entry, ctx)) throw new Error("Observation denied");
  if (rules.some(rule => rule.status === "active" && rule.source === source.id &&
      rule.subscriber.actor === actor && permitted(rule, ctx) &&
      entry.outcomes.some(outcome => rule.outcomes.includes(outcome)))) throw new Error("Overlapping subscription");
  return [...rules, entry];
}

/** @param {Domain} state @param {Set<string>} revoked @returns {Domain["graph"]} */
function withdraw(state, revoked) {
  const graph = state.graph;
  const unclaimed = new Set(graph.pending.flatMap(a =>
    a.state === "ready" && a.intent.kind === "start" ? [a.intent.attempt] : []));
  const removed = new Set();
  const tasks = graph.tasks.map(task => {
    if (!task.notice || !revoked.has(task.notice) || terminal(task)) return task;
    if (task.current && !unclaimed.has(task.current)) return task;
    if (task.current) removed.add(task.current);
    return { ...task, status: /** @type {const} */ ("cancelled") };
  });
  const attempts = graph.attempts.map(attempt => {
    if (!removed.has(attempt.id)) return attempt;
    const { grant, ...ended } = attempt;
    return { ...ended, phase: /** @type {const} */ ("ended"), stopRequested: true };
  });
  const pending = graph.pending.flatMap(action => {
    const { state, intent } = action;
    if (state !== "ready") return [action];
    if (intent.kind === "deliver" && revoked.has(intent.message)) {
      if (action.redeliveryUntilMs === undefined) return [];
      return [{ ...action, state: /** @type {const} */ ("unknown") }];
    }
    return intent.kind === "start" && removed.has(intent.attempt) ? [] : [action];
  });
  const mail = graph.mail.map(m => revoked.has(m.id) && (m.delivery === "pending" || m.delivery === "unknown")
    ? { ...m, delivery: /** @type {const} */ ("suppressed") } : m);
  return { ...graph, tasks, attempts, pending, mail };
}

/** @param {Domain["graph"]} graph @param {CompletionBatch} batch
 * @param {DomainEvent["fact"]} fact @param {Set<string>} revoked @returns {CompletionBatch[]} */
function reconcile(graph, batch, fact, revoked) {
  if (batch.state === "suppressed") return [batch];
  if (batch.awaiting && fact.kind === "receipt" && fact.action === batch.awaiting) {
    const { awaiting, ...unblocked } = batch;
    if (fact.evidence === "accepted") return [{ ...unblocked, state: "suppressed" }];
    if (fact.evidence === "rejected") batch = unblocked;
  }
  const items = batch.items.filter(item => available(graph, item) &&
    !(fact.kind === "stop" && item.outcome !== "cancelled" && item.task === fact.task));
  if (items.length === batch.items.length) return [batch];
  const note = graph.mail.find(m => m.id === batch.id);
  if (note?.delivery === "accepted" || note?.delivery === "rejected") return [batch];
  revoked.add(batch.id);
  /** @type {CompletionBatch} */
  const original = { ...batch, state: "suppressed" };
  if (!items.length) return [original];
  const action = graph.pending.find(a => a.intent.kind === "deliver" ? a.intent.message === batch.id :
    (a.intent.kind === "start" || a.intent.kind === "resume") && a.intent.messageIds.includes(batch.id));
  const awaiting = action && (action.state !== "ready" || action.redeliveryUntilMs !== undefined)
    ? action.id : batch.awaiting;
  // An older receipt must never consume the replacement under the same ID.
  const id = canonical([graph.scope, "replacement", batch.subscription, graph.revision, items[0].message ?? items[0].task]);
  return [original, { id, items, subscription: batch.subscription, state: "pending",
    boundary: batch.boundary, ...(awaiting && { awaiting }) }];
}

/** @param {Domain} state @param {DomainEvent} event @param {Facts} ctx @returns {Partial<Domain>} */
export function prepareSubscriptions(state, event, ctx) {
  const { fact } = event;
  if (!state.subscriptions && fact.kind !== "subscribe" && fact.kind !== "unsubscribe") return {};
  const previous = state.subscriptions ?? { rules: [], batches: [], boundary: 0 };
  const rules = update(previous.rules, event, ctx);
  const byId = new Map(rules.map(rule => [rule.id, rule]));
  const revoked = new Set();
  /** @type {Mail[]} */
  const mail = [];
  /** @type {Task[]} */
  const tasks = [];
  /** @type {Array<Domain["owners"][number]>} */
  const owners = [];
  const adjusted = previous.batches.flatMap(batch => reconcile(state.graph, batch, fact, revoked));
  const batches = adjusted.map(batch => {
    if (batch.state === "suppressed") return batch;
    const rule = byId.get(batch.subscription);
    if (!rule || !permitted(rule, ctx)) {
      revoked.add(batch.id);
      return { ...batch, state: /** @type {const} */ ("suppressed") };
    }
    if (batch.state === "issued" || batch.awaiting || fact.kind !== "tick") return batch;
    const { actor: to, instance } = rule.subscriber;
    const target = Object.hasOwn(ctx.targets, to) && ctx.targets[to];
    if (!target || target.instance !== instance || target.state === "held" || target.state === "offline") return batch;
    /** @type {Mail} */
    const note = { id: batch.id, kind: "note", from: rule.source, to, body: canonical(batch.items), delivery: "pending" };
    if (!deliveryRoute(note, target)) {
      if (!ctx.roster || target.state !== "idle" || !target.caps.routes.includes("wake") ||
          !checkAccess(ctx.roster, { scope: event.scope, actor: rule.source, instance: rule.sourceInstance,
            generation: rule.sourceGeneration, action: "delegate", target: to })) return batch;
      const id = canonical(["notice", note.id]);
      tasks.push({ id, lane: rule.source, target: to, owner: rule.source, input: note.body,
        status: "ready", epoch: 0, waitsFor: [], after: [], notice: note.id });
      owners.push({ task: id, epoch: 0, generation: rule.sourceGeneration, targetGeneration: rule.subscriber.generation });
    }
    mail.push(note);
    return { ...batch, state: /** @type {const} */ ("issued") };
  });
  const graph = revoked.size ? withdraw(state, revoked) : state.graph;
  const boundary = ["release", "report", "receipt"].includes(fact.kind) ? previous.boundary : graph.revision + 1;
  return {
    subscriptions: { rules, batches, boundary },
    graph: { ...graph, tasks: [...graph.tasks, ...tasks], mail: [...graph.mail, ...mail] },
    owners: [...state.owners, ...owners],
  };
}

/** @param {Domain} state @param {Domain} next @param {DomainEvent} event @param {Facts} ctx
 * @returns {Partial<Domain>} */
export function recordCompletions(state, next, event, ctx) {
  const subscriptions = next.subscriptions;
  if (!subscriptions?.rules.length) return {};
  let { boundary } = subscriptions;
  const rules = [...subscriptions.rules];
  const batches = [...subscriptions.batches];
  const latest = new Map(batches.map((batch, i) => [batch.subscription, i]));
  const old = new Map(state.graph.tasks.map(t => [t.id, t.status]));
  for (const task of next.graph.tasks) {
    const outcome = task.status;
    if (task.notice || task.question || task.parentAttempt || old.get(task.id) === outcome ||
        (outcome !== "succeeded" && outcome !== "failed" && outcome !== "cancelled")) continue;
    if (outcome !== "succeeded") boundary = next.graph.revision;
    const binding = next.owners.find(o => o.task === task.id && o.epoch === task.epoch);
    const result = next.graph.mail.find(m => m.kind === "result" && m.task === task.id && m.attempt === task.current);
    if (result?.delivery === "suppressed") continue;
    /** @type {Completion} */
    const item = { task: task.id, outcome,
      ...(task.current && { attempt: task.current }), ...(result && { message: result.id }) };
    for (const [index, rule] of rules.entries()) {
      if (rule.status !== "active" || rule.source !== task.target ||
          binding?.targetGeneration !== rule.sourceGeneration ||
          !rule.outcomes.includes(outcome) || !permitted(rule, ctx)) continue;
      if (rule.mode === "once") rules[index] = { ...rule, status: "consumed" };
      if (result?.to === rule.subscriber.actor) continue;
      const last = latest.get(rule.id) ?? -1;
      const tail = batches[last];
      if (outcome === "succeeded" && tail && tail.boundary === boundary &&
          tail.state === "pending" && tail.items[0].outcome === "succeeded" && tail.items.length < rule.limit) {
        batches[last] = { ...tail, items: [...tail.items, item] };
      } else {
        const id = canonical([event.scope, "completion", rule.id, task.id, task.current ?? null]);
        latest.set(rule.id, batches.length);
        batches.push({ id, subscription: rule.id, boundary, items: [item], state: "pending" });
      }
    }
  }
  return { subscriptions: { rules, batches, boundary } };
}
