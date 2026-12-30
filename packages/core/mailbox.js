/** @import {MailEnvelope, MailboxSnapshot, MailQuery, MailSelection} from "../agentkernel/mailbox.js" */
import { canonical } from "./wire.js";

// Orca 8a238481, Copyright (c) 2026 Lovecast Inc. See licenses/orca-MIT.txt.
const rank = { urgent: 0, high: 1, normal: 2 };

/** @param {MailEnvelope} a @param {MailEnvelope} b */
function arrival(a, b) {
  return a.sequence - b.sequence;
}

/** @param {MailEnvelope} a @param {MailEnvelope} b */
function compareMailQueuePosition(a, b) {
  return rank[a.priority] - rank[b.priority] || arrival(a, b);
}

/**
 * @param {Map<string, MailEnvelope[]>} buckets
 * @param {typeof arrival} compare
 * @returns {Generator<MailEnvelope>}
 */
function* iterateTypedAudienceBucket(buckets, compare) {
  const heads = [...buckets.values()].map(entries => {
    const iter = entries.sort(compare).values();
    return { iter, next: iter.next() };
  });
  for (;;) {
    /** @type {typeof heads[number] | undefined} */
    let chosen;
    for (const head of heads) {
      if (head.next.done) continue;
      if (!chosen || chosen.next.done || compare(head.next.value, chosen.next.value) < 0) chosen = head;
    }
    if (!chosen || chosen.next.done) return;
    yield chosen.next.value;
    chosen.next = chosen.iter.next();
  }
}

/** @param {unknown} value */
function validId(value) {
  return typeof value === "string" && value.trim().length > 0 && !/[\ud800-\udfff]/u.test(value);
}

/** @param {number} n */
function ordinal(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

/** @param {MailboxSnapshot} snapshot @param {MailQuery} request @returns {MailSelection} */
export function selectMail(snapshot, request) {
  const reader = snapshot?.reader;
  if (snapshot?.authorized !== true || !reader || !request || reader.scope !== request.scope ||
      reader.actor !== request.actor || reader.instance !== request.instance ||
      reader.generation !== request.generation) return { kind: "unknown", reason: "authority" };
  if (snapshot.complete !== true) return { kind: "unknown", reason: "incomplete" };
  const { order, entries, revision } = snapshot;
  const { limit, after } = request;
  const invalid = /** @type {const} */ ({ kind: "unknown", reason: "invalid" });
  const stale = /** @type {const} */ ({ kind: "unknown", reason: "stale" });
  if (![reader.scope, reader.actor, reader.instance].every(validId) || !ordinal(reader.generation) ||
      !ordinal(revision) || !ordinal(request.revision) || !ordinal(limit) || !limit ||
      !Array.isArray(entries) || !Array.isArray(request.types) ||
      (order !== "priority" && order !== "fifo")) return invalid;
  if (revision !== request.revision) return stale;
  const types = new Set(request.types);
  for (const type of types) if (!validId(type)) return invalid;
  const prefix = canonical([reader.scope, reader.actor, reader.instance, reader.generation,
    revision, order, [...types].sort()]) + ":";
  if (after !== undefined && (typeof after !== "string" || !after.startsWith(prefix))) return stale;
  let resume = after?.slice(prefix.length);

  /** @type {Map<string, MailEnvelope[]>} */
  const buckets = new Map();
  const ids = new Set();
  const positions = new Set();
  for (const entry of entries) {
    if (!entry || !validId(entry.scope)) return invalid;
    if (entry.scope !== reader.scope) continue;
    if (!validId(entry.to)) return invalid;
    if (entry.to !== reader.actor) continue;
    if (!ordinal(entry.generation)) return invalid;
    if (entry.generation !== reader.generation) continue;
    if (!validId(entry.id) || !ordinal(entry.sequence) ||
        ids.has(entry.id) || positions.has(entry.sequence)) return invalid;
    ids.add(entry.id);
    positions.add(entry.sequence);
    if (entry.visible === false) continue;
    if (entry.visible !== true || typeof entry.unread !== "boolean" || !validId(entry.type) ||
        typeof entry.priority !== "string" || !Object.hasOwn(rank, entry.priority)) return invalid;
    if (!entry.unread || !types.has(entry.type)) continue;
    const bucket = buckets.get(entry.type);
    if (bucket) bucket.push(entry);
    else buckets.set(entry.type, [entry]);
  }

  /** @param {MailEnvelope} item */
  const position = item => canonical([item.priority, item.sequence, item.id]);
  const compare = order === "priority" ? compareMailQueuePosition : arrival;
  /** @type {MailEnvelope[]} */
  const selected = [];
  let next;
  for (const item of iterateTypedAudienceBucket(buckets, compare)) {
    if (resume !== undefined) {
      if (position(item) === resume) resume = undefined;
      continue;
    }
    if (selected.length === limit) {
      next = prefix + position(selected[selected.length - 1]);
      break;
    }
    selected.push(item);
  }
  if (resume !== undefined) return stale;
  const messageIds = selected.sort(arrival).map(m => m.id);
  return next ? { kind: "selected", messageIds, hasMore: true, next } : { kind: "selected", messageIds, hasMore: false };
}
