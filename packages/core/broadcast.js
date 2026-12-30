/** @import {Domain, DomainEvent, Facts} from "../agentkernel/domain.js" */
/** @import {Broadcast, BroadcastCopy} from "../agentkernel/broadcast.js" */
/** @import {Mail} from "../agentkernel/coordination.js" */
import { canonical } from "./wire.js";
import { active, checkAccess } from "./membership.js";
import { uniqueIds } from "./graph.js";

/** @param {Broadcast} group @param {BroadcastCopy} copy @param {Facts} ctx */
function allowed(group, copy, ctx) {
  const member = ctx.roster && active(ctx.roster, copy.to);
  return !!ctx.roster && member?.visibility === "managed" && member.instance === copy.instance &&
    member.generation === copy.generation &&
    checkAccess(ctx.roster, { ...group.sender, action: "send", target: copy.to });
}

/** @param {Domain} domain @param {string} message @param {Facts} ctx */
export function mayDeliverCopy(domain, message, ctx) {
  for (const group of domain.broadcasts ?? []) {
    const copy = group.recipients?.find(r => r.message === message);
    if (copy) return allowed(group, copy, ctx);
  }
  return true;
}

/** @param {Domain} state @param {DomainEvent} event @param {Facts} ctx @returns {Partial<Domain>} */
export function prepareBroadcasts(state, event, ctx) {
  const { fact, scope, actor } = event;
  if (fact.kind !== "broadcast" && !state.broadcasts) return {};
  const roster = ctx.roster;
  if (!roster) throw new Error("Broadcasts require current membership");
  const groups = [...(state.broadcasts ?? [])];
  if (fact.kind === "broadcast") {
    const sender = active(roster, actor);
    if (!sender || actor === "@host" || sender.visibility !== "managed") throw new Error("Missing sender");
    if (fact.audience.kind === "members") uniqueIds(fact.audience.members);
    if (groups.some(g => g.sender.actor === actor && g.sender.generation === sender.generation &&
        g.id === fact.id)) throw new Error("Duplicate broadcast");
    groups.push({ ...fact, sender: { scope, actor, instance: sender.instance, generation: sender.generation } });
  }
  const graph = state.graph;
  const removed = new Set();
  const reserved = new Set(graph.mail.map(m => m.id));
  /** @type {Mail[]} */
  const mail = [];
  const broadcasts = groups.map(group => {
    if (group.recipients) {
      for (const copy of group.recipients) if (!allowed(group, copy, ctx)) removed.add(copy.message);
      return group;
    }
    if (group.freeze === "delivery" && fact.kind !== "tick") return group;
    const audience = group.audience;
    const names = audience.kind === "members" ? new Set(audience.members) : null;
    const recipients = [];
    for (const member of roster.members) {
      const { id: to, instance, generation } = member;
      if (member.leftAtRevision !== undefined || to === group.sender.actor || (names && !names.has(to)) ||
          (audience.kind === "role" && audience.role !== member.role)) continue;
      const message = canonical([scope, "broadcast", group.sender, group.id, to, generation]);
      const copy = { message, to, instance, generation };
      if (allowed(group, copy, ctx)) recipients.push(copy);
    }
    if (group.freeze === "delivery" && recipients.length && !recipients.some(({ to, instance }) => {
      const endpoint = Object.hasOwn(ctx.targets, to) && ctx.targets[to];
      return endpoint && endpoint.instance === instance && (endpoint.state === "idle" || endpoint.state === "busy") &&
        (endpoint.caps.routes.includes("queue") || (endpoint.state === "busy" && endpoint.caps.routes.includes("steer")));
    })) return group;
    for (const { to, message } of recipients) {
      if (reserved.has(message)) throw new Error("Broadcast ID collision");
      reserved.add(message);
      mail.push({ kind: "note", from: group.sender.actor, to, id: message, body: group.body, delivery: "pending" });
    }
    return { ...group, recipients, rosterRevision: roster.revision };
  });
  if (!removed.size) return { broadcasts, graph: { ...graph, mail: [...graph.mail, ...mail] } };
  const pending = graph.pending.filter(action => action.state !== "ready" || action.redeliveryUntilMs !== undefined ||
    action.intent.kind !== "deliver" || !removed.has(action.intent.message)).map(action => {
    const intent = action.intent;
    if (action.state === "ready" && intent.kind === "deliver" && removed.has(intent.message)) {
      return { ...action, state: /** @type {const} */ ("unknown") };
    }
    if (action.state !== "ready" || (intent.kind !== "start" && intent.kind !== "resume")) return action;
    if (!action.guard) throw new Error("Missing broadcast execution guard");
    return { ...action, guard: action.guard, intent: {
      ...intent, messageIds: intent.messageIds.filter(id => !removed.has(id)),
    } };
  });
  return { broadcasts, graph: { ...graph, pending, mail: [...graph.mail.map(m =>
    removed.has(m.id) && (m.delivery === "pending" || m.delivery === "unknown")
      ? { ...m, delivery: /** @type {const} */ ("suppressed") } : m), ...mail] } };
}
