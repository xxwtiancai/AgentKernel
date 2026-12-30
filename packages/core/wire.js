/** @import { DomainEvent } from "../agentkernel/domain.js" */
import { id, text } from "./graph.js";

/** @param {string} value */
function quote(value) {
  if (/[\ud800-\udfff]/u.test(value)) throw new TypeError("Unpaired surrogate");
  return JSON.stringify(value);
}

/** @param {unknown} value */
export function canonical(value) {
  const parents = new Set();

  /** @param {unknown} item @returns {string} */
  function encode(item) {
    if (typeof item === "string") return quote(item);
    if (item === null || typeof item === "boolean") return String(item);
    if (typeof item === "number") {
      if (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item))) {
        throw new TypeError("Number outside the JSON wire range");
      }
      return JSON.stringify(item);
    }
    if (typeof item !== "object" || parents.has(item)) throw new TypeError("Expected acyclic JSON data");
    const array = Array.isArray(item);
    const proto = Object.getPrototypeOf(item);
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) {
      throw new TypeError("Expected a plain record or array");
    }
    parents.add(item);
    const keys = Reflect.ownKeys(item);
    if (array) {
      if (keys.pop() !== "length" || keys.length !== item.length) throw new TypeError("Expected a dense array");
    } else {
      keys.sort();
    }
    const parts = keys.map((key, index) => {
      const property = Object.getOwnPropertyDescriptor(item, key);
      if (typeof key !== "string" || (array && key !== String(index)) ||
          !property?.enumerable || !Object.hasOwn(property, "value")) {
        throw new TypeError("Expected enumerable JSON fields");
      }
      return array ? encode(property.value) : quote(key) + ":" + encode(property.value);
    });
    parents.delete(item);
    return array ? "[" + parts.join(",") + "]" : "{" + parts.join(",") + "}";
  }
  return encode(value);
}

/** @typedef {(value: unknown) => void} Check */
/** @typedef {Record<string, Check>} Fields */

/** @param {unknown} value @returns {Record<string, unknown>} */
function record(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected a record");
  return /** @type {Record<string, unknown>} */ (value);
}

/** @param {Fields} fields @returns {Check} */
function shape(fields) {
  return value => {
    const row = record(value);
    for (const key of Object.keys(row)) {
      if (!Object.hasOwn(fields, key)) throw new TypeError("Unknown event field");
    }
    for (const [key, check] of Object.entries(fields)) check(Object.hasOwn(row, key) ? row[key] : undefined);
  };
}

/** @param {Record<string, Fields>} variants @returns {Check} */
function tagged(variants) {
  return value => {
    const row = record(value);
    const tag = row.kind;
    if (typeof tag !== "string" || !Object.hasOwn(variants, tag)) throw new TypeError("Unknown action");
    shape({ kind: id, ...variants[tag] })(row);
  };
}

/** @param {Check} check @returns {Check} */
function optional(check) {
  return value => { if (value !== undefined) check(value); };
}

/** @param {Check} check @returns {Check} */
function list(check) {
  return value => {
    if (!Array.isArray(value)) throw new TypeError("Expected an array");
    for (const item of value) check(item);
  };
}

/** @param {...unknown} values @returns {Check} */
function oneOf(...values) {
  return value => { if (!values.includes(value)) throw new TypeError("Unsupported field value"); };
}

/** @param {unknown} value */
function count(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError("Expected a nonnegative safe integer");
  }
}

const control = { task: id, epoch: count };
const turn = { attempt: id, grant: id };
const question = { id, to: id, body: text, followOwner: optional(oneOf(true, false)) };
const addressed = { ...question, from: id, task: id, attempt: id };
const mail = tagged({
  note: { id, from: id, to: id, body: text },
  question: addressed,
  answer: { ...addressed, replyTo: id },
});
const job = { to: id, input: text, after: list(id) };
const requirement = shape({ task: id, condition: oneOf("verdict", "approved"), version: id });
const call = shape({ task: id, attempt: id, grant: id, version: id, invocation: id, target: id,
  resource: id, action: id, paramsDigest: id });
const fact = tagged({
  approval: { command: tagged({
    request: { id, call, to: id, requested: oneOf("once", "session", "permanent"), untilMs: count },
    allow: { id, untilMs: count }, deny: { id }, withdraw: { id }, expire: { id },
    consume: { id, call },
  }) },
  broadcast: { id, body: text, freeze: oneOf("submit", "delivery"), priority: oneOf("urgent", "high", "normal"),
    audience: tagged({ members: { members: list(id) }, role: { role: id }, team: {} }) },
  inbox: { operation: oneOf("read", "confirm", "quarantine", "restore"), revision: count, messages: list(id) },
  subscribe: { id, source: id, mode: oneOf("once", "continuous"),
    outcomes: list(oneOf("succeeded", "failed", "cancelled")), limit: count },
  unsubscribe: { id },
  submit: { ...job, task: id, lane: id, requires: optional(list(requirement)),
    version: optional(id), displayParent: optional(id) },
  dependencies: { ...control, version: id, revision: count, add: list(id), remove: list(id) },
  post: { mail },
  park: { ...turn, open: list(tagged({ question, task: { id, ...job } })),
    waitFor: list(shape({ kind: oneOf("question", "task"), id })) },
  release: { grant: id },
  redeliver: { action: id, validUntilMs: count },
  report: { ...turn, result: text, outcome: oneOf("succeeded", "failed") },
  stopped: turn,
  receipt: { action: id, evidence: oneOf("accepted", "rejected", "unknown", "stopped"), sendGeneration: optional(count),
    session: optional(id), run: optional(id) },
  handoff: { ...control, to: id },
  retry: { ...control, notBeforeMs: optional(count) },
  stop: control,
  tick: {},
  gate: { ...control, id, to: id },
  resolve: { id, body: text },
  hold: { ...control, id },
  unhold: { ...control, id },
  verdict: { ...turn, task: id, version: id, decision: oneOf("approve", "reject") },
});
const event = shape({ schema: oneOf(2), id, actor: id, scope: id, fact });

/** @param {unknown} value @returns {DomainEvent} */
export function decodeEvent(value) {
  const copy = JSON.parse(canonical(value));
  event(copy);
  if (copy.fact.kind === "dependencies") {
    const ids = [...copy.fact.add, ...copy.fact.remove];
    if (!ids.length || new Set(ids).size !== ids.length) throw new TypeError("Expected a nonempty disjoint delta");
  }
  return copy;
}
