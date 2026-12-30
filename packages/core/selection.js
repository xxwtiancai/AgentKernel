/** @import { WorkCandidate, WorkPool, SelectionCursor, SelectionOptions, Selection } from "../agentkernel/selection.js" */
import { id, rotation, uniqueIds } from "./graph.js";

/** @param {number} value @param {number} [minimum] */
function amount(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError("Invalid work quantity");
}

/** @param {readonly WorkCandidate[]} input @param {readonly WorkPool[]} pools */
function validate(input, pools) {
  uniqueIds(pools.map(p => p.id));
  for (const p of pools) {
    amount(p.used);
    if (p.capacity !== null) amount(p.capacity);
    if (p.paused !== undefined && typeof p.paused !== "boolean") throw new TypeError("Invalid pause");
  }
  uniqueIds(input.map(item => item.id));
  const orders = new Set();
  for (const item of input) {
    id(item.tenant);
    id(item.parent);
    if (item.blocked !== undefined) id(item.blocked);
    if (item.deferred !== undefined && typeof item.deferred !== "boolean") throw new TypeError("Invalid watermark flag");
    if (item.manual !== undefined && typeof item.manual !== "boolean") throw new TypeError("Invalid manual flag");
    if (item.priority !== undefined && !Number.isSafeInteger(item.priority)) throw new RangeError("Invalid priority");
    amount(item.order);
    if (orders.has(item.order)) throw new Error("Duplicate work order");
    orders.add(item.order);
    amount(item.enqueuedAtMs);
    for (const time of [item.readyAtMs, item.deadlineMs, item.expiresAtMs]) if (time !== undefined) amount(time);
    if (!Array.isArray(item.needs) || !item.needs.length) throw new Error("Missing resource requests");
    uniqueIds(item.needs.map(n => n.pool));
    for (const need of item.needs) amount(need.units, 1);
  }
}

/** @param {WorkCandidate} item @param {Map<string, WorkPool>} limits @param {number} now */
function obstacle(item, limits, now) {
  const id = item.id;
  if (item.blocked !== undefined) return { id, code: item.blocked };
  if (item.expiresAtMs !== undefined && item.expiresAtMs <= now) return { id, code: "expired" };
  if (Math.max(item.enqueuedAtMs, item.readyAtMs ?? 0) > now) return { id, code: "delayed" };
  let full;
  for (const { pool, units } of item.needs) {
    const limit = limits.get(pool);
    if (!limit) return { id, code: "missing_pool", pool };
    if (limit.paused) return { id, code: "paused", pool };
    if (limit.capacity === null) continue;
    if (units > limit.capacity) return { id, code: "unsatisfiable", pool };
    if (units > limit.capacity - limit.used) full ??= { id, code: "capacity", pool };
  }
  return full;
}

/** @param {Set<string>} order @param {string} chosen */
function moveLast(order, chosen) {
  order.delete(chosen);
  order.add(chosen);
  return [...order];
}

/** @param {readonly WorkCandidate[]} candidates @param {readonly WorkPool[]} pools
 * @param {SelectionOptions} options @returns {Selection} */
export function selectWork(candidates, pools, options) {
  const { policy = "fair", nowMs, agingMs = 1000, requested } = options;
  /** @type {SelectionCursor} */
  const cursor = options.cursor ?? { tenants: [], parents: [] };
  uniqueIds(cursor.tenants);
  uniqueIds(cursor.parents.map(p => p.tenant));
  for (const row of cursor.parents) {
    uniqueIds(row.order);
    uniqueIds(row.manual);
  }
  const priorWait = cursor.waiting ?? [];
  uniqueIds(priorWait.map(w => w.id));
  for (const row of priorWait) amount(row.remaining);
  amount(nowMs);
  amount(agingMs, 1);
  if (requested !== undefined) id(requested);
  if (!["fair", "fifo", "priority", "deadline", "aging"].includes(policy)) throw new Error("Unknown selection policy");
  validate(candidates, pools);
  const limits = new Map(pools.map(p => [p.id, p]));
  const ordered = [...candidates].sort((a, b) => a.order - b.order);
  /** @type {Map<string, { id: string, code: string, pool?: string }>} */
  const reasons = new Map();
  for (const item of ordered) {
    const blocked = obstacle(item, limits, nowMs);
    if (blocked) reasons.set(item.id, blocked);
  }
  const eligible = ordered.filter(item => !reasons.has(item.id));
  const fair = policy === "fair";
  const previous = new Map(priorWait.map(w => [w.id, w.remaining]));
  const round = new Set(eligible.filter(item => !item.deferred).map(item => item.tenant)).size;
  const waiting = [];
  /** @type {Map<string, { id: string, units: number }>} */
  const protectedUnits = new Map();
  if (fair) for (const item of ordered) {
    if (item.blocked !== undefined) continue;
    const blocked = reasons.get(item.id);
    if (blocked && blocked.code !== "capacity") continue;
    const finite = item.needs.filter(n => limits.get(n.pool)?.capacity !== null);
    if (finite.length < 2 && !finite.some(n => n.units > 1)) continue;
    const left = previous.get(item.id);
    if (left === undefined && (!blocked || item.deferred)) continue;
    const remaining = left ?? round;
    waiting.push({ id: item.id, remaining: item.deferred ? remaining : Math.max(0, remaining - 1) });
    if (remaining || finite.some(n => protectedUnits.has(n.pool))) continue;
    for (const { pool, units } of finite) protectedUnits.set(pool, { id: item.id, units });
  }
  const choices = eligible.filter(item => {
    if (item.deferred) {
      reasons.set(item.id, { id: item.id, code: "after_watermark" });
      return false;
    }
    if (requested !== undefined && requested !== item.id) return false;
    if (!protectedUnits.size) return true;
    for (const { pool, units } of item.needs) {
      const held = protectedUnits.get(pool);
      const p = limits.get(pool);
      if (held && held.id !== item.id && p && p.capacity !== null && units > p.capacity - p.used - held.units) {
        reasons.set(item.id, { id: item.id, code: "reserved", pool });
        return false;
      }
    }
    return true;
  });
  if (!choices.length) return { cursor, reasons: [...reasons.values()] };
  const rotationMembers = ordered.filter(item => item.deferred || !reasons.has(item.id));
  const tenants = rotation(cursor.tenants, rotationMembers.map(item => item.tenant));
  const available = new Set(choices.map(item => item.tenant));
  const tenant = [...tenants].find(t => available.has(t));
  const prior = cursor.parents.find(p => p.tenant === tenant);
  const parents = rotation(prior?.order, rotationMembers.filter(c => c.tenant === tenant).map(c => c.parent));
  const ready = new Set(choices.filter(c => c.tenant === tenant).map(c => c.parent));
  const parent = [...parents].find(p => ready.has(p));
  const lane = fair ? choices.filter(c => c.tenant === tenant && c.parent === parent) : choices;
  const manual = fair && !prior?.manual.includes(parent ?? "");
  const preferred = fair ? lane.filter(item => Boolean(item.manual) === manual) : [];
  /** @param {WorkCandidate} item */
  const score = item => BigInt(item.priority ?? 0) +
    (fair || policy === "aging" ? BigInt(Math.floor((nowMs - item.enqueuedAtMs) / agingMs)) : 0n);
  const chosen = (preferred.length ? preferred : lane).reduce((a, b) => {
    if (policy === "fifo") return a;
    if (policy === "deadline") return (b.deadlineMs ?? Infinity) < (a.deadlineMs ?? Infinity) ? b : a;
    return score(b) > score(a) ? b : a;
  });
  const result = { selected: chosen.id, reasons: [...reasons.values()] };
  if (!fair) return { ...result, cursor };
  const updated = cursor.parents.filter(p => tenants.has(p.tenant) && p.tenant !== chosen.tenant);
  const used = new Set(prior?.manual.filter(p => parents.has(p)));
  if (chosen.manual) used.add(chosen.parent);
  else used.delete(chosen.parent);
  updated.push({ tenant: chosen.tenant, order: moveLast(parents, chosen.parent), manual: [...used] });
  return { ...result, cursor: {
    tenants: moveLast(tenants, chosen.tenant), parents: updated,
    waiting: waiting.filter(row => row.id !== chosen.id),
  } };
}
