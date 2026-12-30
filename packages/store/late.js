/** @import { Domain, DomainDecision, DomainEvent, Facts } from "../agentkernel/domain.js" */
import { decide } from "../core/domain.js";
import { canonical, decodeEvent } from "../core/wire.js";

/** @param {DomainEvent} event @param {string} namespace */
export function lateKey(event, namespace) {
  return canonical([event.scope, namespace, event.actor, event.id]);
}

/** @param {string} scope @param {unknown} raw */
export function readLate(scope, raw) {
  if (typeof raw !== "string") throw new Error("Invalid history row");
  /** @type {{ event: unknown; namespace: unknown; instance: unknown }} */
  const entry = JSON.parse(raw);
  if (typeof entry?.namespace !== "string" || typeof entry.instance !== "string") {
    throw new Error("Missing report identity");
  }
  const event = decodeEvent(entry.event);
  if (event.scope !== scope || event.fact.kind !== "report") throw new Error("Invalid late report");
  return { event, namespace: entry.namespace, instance: entry.instance };
}

/** @param {Domain} state @param {DomainEvent} event @param {Facts} facts
 * @param {Iterable<Record<string, unknown>>} rows
 * @returns {{ decision: DomainDecision; late?: string }} */
export function decideWithLate(state, event, facts, rows) {
  const key = lateKey(event, facts.namespace);
  for (const row of rows) {
    const prior = readLate(state.graph.scope, row.entry);
    if (lateKey(prior.event, prior.namespace) !== key) continue;
    const fact = prior.event.fact;
    if (fact.kind !== "report") throw new Error("Invalid late report");
    const turn = state.instances.find(i => i.attempt === fact.attempt && i.grant === fact.grant);
    // Give the domain its normal authorization and replay checks without recording a successful command.
    const receipt = {
      key, payload: canonical([fact, null]), instance: prior.instance, revision: state.graph.revision,
      decisionId: canonical([key, facts.generation, facts.policy, state.graph.revision]),
      ...(turn?.generation === undefined ? {} : { memberGeneration: turn.generation }),
    };
    const replay = decide({ ...state, receipts: [receipt] }, event, facts);
    const outcome = replay.outcome === "conflict" ? "conflict" : "stale";
    return { decision: { ...replay, next: state, outcome, actions: [], reasons: [{ subject: event.id, code: outcome }] } };
  }

  const decision = decide(state, event, facts);
  if (decision.outcome !== "stale" || event.fact.kind !== "report" ||
      state.receipts.some(r => r.key === key)) return { decision };
  const { attempt, grant } = event.fact;
  const original = state.graph.attempts.find(a => a.id === attempt);
  const task = state.graph.tasks.find(t => t.id === original?.task);
  const turn = state.instances.find(i => i.attempt === attempt && i.grant === grant);
  const superseded = original?.phase === "ended" && task?.current !== original.id;
  if ((!original?.stopRequested && !superseded) || task?.target !== event.actor || !turn ||
      turn.instance !== facts.instance || turn.generation !== facts.memberGeneration ||
      !Object.hasOwn(facts.targets, event.actor) || facts.targets[event.actor].instance !== turn.instance) {
    return { decision };
  }
  return { decision, late: canonical({ event, namespace: facts.namespace, instance: facts.instance }) };
}
