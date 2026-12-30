/** @import {Domain, DomainEvent, Facts} from "../agentkernel/domain.js" */
/** @import {Identity} from "../agentkernel/membership.js" */
/** @import {InboxAuthority, InboxPage, InboxQuery, InboxReceipt} from "../agentkernel/inbox.js" */
/** @import {MailEnvelope} from "../agentkernel/mailbox.js" */
import { active } from "./membership.js";
import { selectMail } from "./mailbox.js";
import { mayNotify } from "./subscriptions.js";
import { canonical } from "./wire.js";

const kinds = /** @type {const} */ (["note", "question", "answer", "result"]);

/** @param {Domain} state @param {Facts} facts @returns {Identity | undefined} */
function reader(state, facts) {
  const roster = facts?.roster;
  const scope = state.graph.scope;
  if (!roster || state.rosterRevision === undefined || facts.authorized !== true || facts.capability ||
      !facts.targets || !Number.isSafeInteger(roster.revision) || !Number.isSafeInteger(roster.updatedAtMs) ||
      typeof facts.policy !== "string" || !facts.policy.trim() || typeof facts.namespace !== "string" || !facts.namespace.trim() ||
      facts.generation !== state.generation || (facts.mode !== "L2" && facts.mode !== "L3") ||
      !Number.isSafeInteger(facts.nowMs) || facts.nowMs < roster.updatedAtMs ||
      roster.scope !== scope || roster.revision < state.rosterRevision) return;
  const member = active(roster, facts.principal);
  if (member?.visibility !== "managed" || member.instance !== facts.instance ||
      member.generation !== facts.memberGeneration) return;
  if (Object.hasOwn(facts.targets, member.id) && facts.targets[member.id].instance !== member.instance) return;
  return { scope, actor: member.id, instance: member.instance, generation: member.generation };
}

/** @param {InboxReceipt} row @param {Identity} identity */
function matches(row, identity) {
  const { actor, generation, instance, scope } = row.recipient;
  return actor === identity.actor && generation === identity.generation &&
    instance === identity.instance && scope === identity.scope;
}

/** @param {Domain} state @param {Identity} identity @param {Facts} facts */
function addressed(state, identity, facts) {
  const bound = new Set(state.recipients.filter(r =>
    r.to === identity.actor && r.generation === identity.generation).map(r => r.message));
  return state.graph.mail.filter(mail => mail.to === identity.actor && bound.has(mail.id) &&
    mail.delivery !== "suppressed" && mayNotify(state, mail.id, facts));
}

/** @param {Domain} state @param {InboxQuery} query @param {InboxAuthority} facts @returns {InboxPage} */
export function readInbox(state, query, facts) {
  const identity = reader(state, facts);
  const denied = /** @type {const} */ ({ kind: "unknown", reason: "authority" });
  const stale = /** @type {const} */ ({ kind: "unknown", reason: "stale" });
  const invalid = /** @type {const} */ ({ kind: "unknown", reason: "invalid" });
  if (!identity || !query || identity.actor !== query.actor || identity.scope !== query.scope ||
      identity.instance !== query.instance || identity.generation !== query.generation) return denied;
  const revision = state.graph.revision;
  if (query.revision !== revision) return stale;
  const { view = "unread", types = kinds, limit, after, bodies = false, contains, order = "fifo" } = query;
  if (!["unread", "unconfirmed", "all", "quarantined"].includes(view) ||
      !Array.isArray(types) || !types.every(type => kinds.includes(type)) ||
      !Number.isSafeInteger(limit) || limit < 1 || typeof bodies !== "boolean" ||
      (contains !== undefined && (!bodies || typeof contains !== "string" || !contains.length))) return invalid;
  if (bodies && !Array.isArray(facts.bodyIds)) return denied;
  const prefix = canonical([facts.generation, facts.namespace, facts.policy, facts.roster?.revision,
    view, bodies, contains ?? null]) + ":";
  if (after !== undefined && (typeof after !== "string" || !after.startsWith(prefix))) return stale;

  const allowed = new Set(bodies ? facts.bodyIds : undefined);
  const marks = new Map(state.inbox?.filter(r => matches(r, identity)).map(r => [r.message, r]));
  const messages = addressed(state, identity, facts);
  const priorities = new Map(state.broadcasts?.flatMap(group =>
    (group.recipients ?? []).map(copy => /** @type {const} */ ([copy.message, group.priority]))));
  const byId = new Map(messages.map(m => [m.id, m]));
  /** @type {MailEnvelope[]} */
  const entries = [];
  for (const [sequence, mail] of messages.entries()) {
    const mark = marks.get(mail.id);
    const isolated = mark?.quarantinedAtMs !== undefined;
    if (isolated !== (view === "quarantined") || (view === "unread" && mark?.readAtMs !== undefined) ||
        (view === "unconfirmed" && mark?.confirmedAtMs !== undefined) || !types.includes(mail.kind)) continue;
    if (bodies && (!allowed.has(mail.id) || (contains !== undefined && !mail.body.includes(contains)))) continue;
    entries.push({ scope: identity.scope, id: mail.id, type: mail.kind, to: mail.to, sequence,
      generation: identity.generation, priority: priorities.get(mail.id) ?? "normal", visible: true, unread: true });
  }
  const selected = selectMail({ reader: identity, revision, authorized: true, complete: true,
    order, entries }, { ...identity, revision, types, limit,
    ...(after === undefined ? {} : { after: after.slice(prefix.length) }) });
  if (selected.kind === "unknown") return selected;
  const items = selected.messageIds.map(id => {
    const mail = byId.get(id);
    if (!mail) throw new Error("Missing selected mail");
    const mark = marks.get(id);
    return { id, kind: mail.kind, from: mail.from, delivery: mail.delivery,
      ...(mail.kind === "note" ? {} : { task: mail.task, attempt: mail.attempt }),
      ...(mail.kind === "answer" ? { replyTo: mail.replyTo } : {}),
      ...(mark?.readAtMs === undefined ? {} : { readAtMs: mark.readAtMs }),
      ...(mark?.confirmedAtMs === undefined ? {} : { confirmedAtMs: mark.confirmedAtMs }),
      ...(mark?.quarantinedAtMs === undefined ? {} : { quarantinedAtMs: mark.quarantinedAtMs }),
      ...(bodies ? { body: mail.body } : {}) };
  });
  return selected.hasMore ? { kind: "page", revision, items, hasMore: true, next: prefix + selected.next }
    : { kind: "page", revision, items, hasMore: false };
}

/** @param {Domain} state @param {DomainEvent} event @param {Facts} facts
 * @returns {readonly InboxReceipt[] | "duplicate" | "stale" | "conflict"} */
export function updateInbox(state, event, facts) {
  const { fact } = event;
  if (fact.kind !== "inbox") throw new TypeError("Expected an inbox command");
  const { messages, revision, operation } = fact;
  if (!messages.length || new Set(messages).size !== messages.length) throw new TypeError("Expected distinct message IDs");
  const recipient = reader(state, facts);
  if (!recipient || recipient.actor !== event.actor || state.graph.revision !== revision) return "stale";
  const ids = new Set(addressed(state, recipient, facts).map(mail => mail.id));
  if (!messages.every(id => ids.has(id))) return "stale";
  const previous = state.inbox ?? [];
  const marks = new Map(previous.filter(r => matches(r, recipient)).map(r => [r.message, r]));
  let changed = false;
  for (const message of messages) {
    /** @type {InboxReceipt} */
    const mark = marks.get(message) ?? { message, recipient };
    if (operation === "restore") {
      if (mark.quarantinedAtMs === undefined) continue;
      const { quarantinedAtMs, ...restored } = mark;
      marks.set(message, restored);
    } else {
      if (operation !== "quarantine" && mark.quarantinedAtMs !== undefined) return "conflict";
      const field = operation === "quarantine" ? "quarantinedAtMs" : operation === "confirm" ? "confirmedAtMs" : "readAtMs";
      if (mark[field] !== undefined) continue;
      marks.set(message, { ...mark, [field]: facts.nowMs });
    }
    changed = true;
  }
  return changed ? [...previous.filter(r => !matches(r, recipient)), ...marks.values()] : "duplicate";
}
