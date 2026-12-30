/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { Domain } from "../agentkernel/domain.js" */
/** @import { Action } from "../agentkernel/coordination.js" */
/** @import { OperationAccess, OperationBinding, OperationCase, OperationEntry, OperationPermission, OperationReview, Operations, OperationsOptions } from "../agentkernel/operations.js" */
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { openStore } from "./sqlite.js";

// The same host commit guard protects both domain writes and audit-only writes.
export const operationWrite = Symbol("operationWrite");

/** @param {"denied" | "stale" | "conflict" | "evidence"} code */
function refuse(code) {
  return Object.assign(new Error("Operation review " + code), { code });
}

/** @param {OperationReview} input @returns {OperationReview} */
function command(input) {
  const raw = canonical(input);
  /** @type {OperationReview} */
  const value = JSON.parse(raw);
  id(value.id, "operation request");
  id(value.reference, "evidence reference");
  const { kind, cursor, reference } = value;
  if (kind === "note" && !["missing", "unavailable", "expired", "inconclusive"].includes(value.reason)) {
    throw new TypeError("Invalid finding");
  }
  if (!["note", "accept-risk", "reconcile"].includes(kind) ||
      canonical({ id: value.id, kind, cursor, reference, ...(kind === "note" && { reason: value.reason }) }) !== raw) {
    throw new TypeError("Invalid review");
  }
  return value;
}

/** @param {Domain} state @param {Action} action @param {OperationEntry | undefined} previous
 * @returns {OperationBinding} */
function binding(state, action, previous) {
  const endpoint = state.endpoints.find(e => e.action === action.id);
  if (!endpoint) throw new Error("Missing original endpoint");
  const original = previous?.cursor.binding;
  const generation = original && previous?.state !== "ready" && original.sendGeneration === action.sendGeneration
    ? original.generation : state.generation;
  return {
    scope: state.graph.scope, generation, action: action.id,
    target: action.intent.target, instance: endpoint.instance,
    ...(endpoint.generation !== undefined && { memberGeneration: endpoint.generation }),
    ...(action.sendGeneration !== undefined && { sendGeneration: action.sendGeneration }),
  };
}

/** Follow only committed in-place transfers. A restored image starts its own history.
 * @param {Connection} db @param {string} scope @param {number} generation */
function writerLineage(db, scope, generation) {
  const domains = [canonical([scope, generation])];
  if (generation === 1 || !db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='agentkernel_migrations'").get()) return domains;
  const rows = db.prepare("SELECT command, result FROM agentkernel_migrations WHERE scope=? ORDER BY rowid DESC");
  for (const row of rows.all(scope)) {
    if (typeof row.command !== "string" || typeof row.result !== "string") throw refuse("stale");
    const { kind, expected } = JSON.parse(row.command);
    const result = JSON.parse(row.result);
    if (kind !== "upgrade" && kind !== "rollback") break;
    if (result.scope !== scope || result.generation !== generation || expected.scope !== scope ||
        expected.generation !== generation - 1 || result.revision !== expected.revision + 1) throw refuse("stale");
    domains.push(canonical([scope, --generation]));
  }
  return domains;
}

/** @param {Connection} db @param {string} scope @param {OperationsOptions} options @returns {Operations} */
export function openOperations(db, scope, { current, verify, reviewWithinMs, store: settings }) {
  if (!Number.isSafeInteger(reviewWithinMs) || reviewWithinMs <= 0) throw new RangeError("Invalid review interval");
  const store = openStore(db, scope, settings);
  const domains = writerLineage(db, scope, store.read().generation);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_operation_reviews (
    domain TEXT NOT NULL, action TEXT NOT NULL, binding TEXT NOT NULL, version INTEGER NOT NULL,
    request TEXT UNIQUE, command TEXT, entry TEXT NOT NULL, PRIMARY KEY(binding, version)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS agentkernel_operation_history ON agentkernel_operation_reviews(domain, action)`);
  const byAction = `SELECT entry FROM agentkernel_operation_reviews
    WHERE domain IN (${domains.map(() => "?").join(",")}) AND action=?`;
  const latest = db.prepare(byAction + " ORDER BY rowid DESC LIMIT 1");
  const past = db.prepare(byAction + " ORDER BY rowid");
  const replay = db.prepare("SELECT command, entry FROM agentkernel_operation_reviews WHERE request=?");
  const append = db.prepare(`INSERT INTO agentkernel_operation_reviews VALUES (?, ?, ?, ?,
    nullif(?, ''), nullif(?, ''), ?)`);

  /** @param {OperationPermission} permission */
  function access(permission) {
    const auth = current();
    const state = store.read();
    const { facts, permissions } = auth;
    if (auth.scope !== scope || !Array.isArray(permissions) ||
        !permissions.includes("inspect") || !permissions.includes(permission) ||
        facts.authorized !== true || facts.mode !== "L2" || facts.principal !== "@host" ||
        facts.generation !== state.generation || !Number.isSafeInteger(facts.nowMs) || facts.nowMs < 0 ||
        (state.rosterRevision !== undefined && !facts.roster) ||
        (facts.roster && (facts.roster.scope !== scope || facts.roster.revision < (state.rosterRevision ?? 0) ||
          facts.roster.updatedAtMs > facts.nowMs))) throw refuse("denied");
    id(auth.operator, "operator");
    id(facts.instance, "host instance");
    id(facts.policy, "policy");
    return { state, auth };
  }

  /** @param {unknown} raw @returns {OperationEntry} */
  function parse(raw) {
    if (typeof raw !== "string") throw new Error("Invalid review entry");
    return JSON.parse(raw);
  }

  /** @param {OperationEntry} entry @param {string} [key] @param {string} [payload] */
  function save(entry, key = "", payload = "") {
    const { binding, version } = entry.cursor;
    append.run(domains[0], canonical(binding.action), canonical(binding),
      version, key, payload, canonical(entry));
    return entry;
  }

  /** @param {Domain} state @param {OperationAccess} auth @param {Action} action @returns {OperationCase | undefined} */
  function describe(state, auth, action) {
    const { intent, guard } = action;
    const retry = intent.kind === "deliver" && (action.sendGeneration ?? 1) > 1;
    if (intent.kind === "inspect" || (!retry && action.state !== "unknown" &&
        !(action.state === "inflight" && intent.kind === "cancel"))) return;
    const row = latest.get(...domains, canonical(action.id));
    const last = row && parse(row.entry);
    if (action.state !== "unknown" && !retry && !last) return;
    const bound = binding(state, action, last);
    const attempt = guard?.attempt && state.graph.attempts.find(a => a.id === guard.attempt);
    const { facts, permissions } = auth;
    /** @type {OperationReview["kind"][]} */
    const actions = ["note", "accept-risk"];
    if (verify) actions.push("reconcile");
    return {
      cursor: { binding: bound, writerGeneration: state.generation,
        revision: state.graph.revision, policy: facts.policy, version: last?.cursor.version ?? 0 },
      kind: intent.kind, state: action.state, ...(guard && { task: guard.task }),
      ...(action.redeliveryUntilMs !== undefined && { redeliveryUntilMs: action.redeliveryUntilMs }),
      ...(attempt && { attempt: attempt.id, ...(attempt.grant && { grant: attempt.grant }) }),
      ...(intent.kind === "deliver" && { message: intent.message }),
      reason: last?.reason ?? "unknown",
      ...(last && { latest: last, reviewByMs: last.reviewByMs }),
      next: !last ? "track" : facts.nowMs >= last.reviewByMs ? "escalate" : "reconcile",
      allowed: last ? actions.filter(kind => permissions.includes(kind)) : [],
    };
  }

  /** @param {Domain} state @param {OperationAccess} auth */
  function cases(state, auth) {
    return state.graph.pending.flatMap(a => describe(state, auth, a) ?? []);
  }

  /** @param {OperationAccess} auth @param {OperationCase} item */
  function record(auth, item) {
    const { facts } = auth;
    const reviewByMs = item.reviewByMs ?? facts.nowMs + reviewWithinMs;
    if (!Number.isSafeInteger(reviewByMs)) throw new RangeError("Invalid review deadline");
    if (item.latest && facts.nowMs < item.latest.atMs) throw refuse("stale");
    return {
      cursor: { ...item.cursor, version: item.cursor.version + 1 },
      state: item.state, operator: auth.operator, hostInstance: facts.instance, atMs: facts.nowMs, reviewByMs,
    };
  }

  /** @param {OperationReview} input */
  function review(input) {
    const value = command(input);
    const { cursor, kind, reference } = value;
    return store[operationWrite](() => {
      const { state, auth } = access(kind);
      const { facts } = auth;
      const key = canonical([scope, state.generation, auth.operator, value.id]);
      const payload = canonical(value);
      const prior = replay.get(key);
      if (prior) {
        if (prior.command !== payload) throw refuse("conflict");
        return parse(prior.entry);
      }
      const action = state.graph.pending.find(a => a.id === cursor.binding.action);
      const item = action && describe(state, auth, action);
      if (!item?.latest || canonical(cursor) !== canonical(item.cursor)) throw refuse("stale");
      if (!item.allowed.includes(kind)) throw refuse("denied");
      const stamp = record(auth, item);
      /** @type {OperationEntry} */
      const entry = { ...stamp, id: value.id, kind, reference, evidence: "unknown",
        reason: kind === "note" ? value.reason : item.reason };
      if (kind !== "reconcile") return save(entry, key, payload);

      const proof = verify?.(reference);
      if (!proof?.binding ||
          !["accepted", "rejected", "unknown", "stopped"].includes(proof.evidence) ||
          (proof.evidence === "stopped" && item.kind !== "cancel")) throw refuse("evidence");
      const { action: original, sendGeneration } = proof.binding;
      const currentSend = cursor.binding.sendGeneration;
      const earlier = proof.evidence === "accepted" && sendGeneration !== undefined &&
        Number.isSafeInteger(sendGeneration) && sendGeneration > 0 &&
        currentSend !== undefined && sendGeneration < currentSend;
      if (item.state === "ready" && !earlier) throw refuse("evidence");
      const priorSend = earlier && past.all(...domains, canonical(cursor.binding.action))
        .map(row => parse(row.entry))
        .find(e => e.state !== "ready" && e.cursor.binding.sendGeneration === sendGeneration);
      const expected = earlier ? { ...cursor.binding, sendGeneration,
        generation: priorSend ? priorSend.cursor.binding.generation : cursor.binding.generation } : cursor.binding;
      if (canonical(proof.binding) !== canonical(expected)) throw refuse("evidence");
      if (proof.evidence === "unknown") return save({ ...entry, reason: "inconclusive" }, key, payload);
      const decision = store.apply({ schema: 2, scope, actor: "@host", id: key, fact: {
        kind: "receipt", action: original, evidence: proof.evidence,
        ...(sendGeneration !== undefined && { sendGeneration }),
      } }, { ...facts, namespace: "agentkernel.operations" }, cursor.revision);
      if (decision.outcome !== "applied") throw refuse("stale");
      return save({ ...entry, evidence: proof.evidence, decisionId: decision.decisionId,
        observedGeneration: proof.binding.generation,
        ...(sendGeneration !== undefined && { observedSendGeneration: sendGeneration }),
        ...(item.kind === "cancel" && proof.evidence !== "stopped" && { reason: "awaiting-stop" }) }, key, payload);
    });
  }

  /** @param {"track" | "recover"} mode */
  function track(mode) {
    return store[operationWrite](() => {
      const { state: before, auth } = access(mode);
      const state = mode === "recover" ? store.recover(auth.facts) : before;
      const interrupted = new Set(before.graph.pending.filter(a => a.state === "inflight").map(a => a.id));
      for (const item of cases(state, auth)) {
        if (!item.latest || (item.state === "unknown" && (item.latest.state !== "unknown" ||
            item.latest.cursor.binding.sendGeneration !== item.cursor.binding.sendGeneration))) {
          save({ ...record(auth, item), kind: "track", evidence: "unknown",
            reason: interrupted.has(item.cursor.binding.action) ? "interrupted" : "unknown" });
        }
      }
      return cases(state, auth);
    });
  }

  return {
    close: store.close,
    recover: () => track("recover"),
    track: () => track("track"),
    inspect() {
      const own = !db.isTransaction;
      if (own) db.exec("BEGIN");
      try {
        const { state, auth } = access("inspect");
        return cases(state, auth);
      } finally {
        if (own) db.exec("ROLLBACK");
      }
    },
    history(action) {
      id(action, "action");
      access("inspect");
      return past.all(...domains, canonical(action)).map(row => parse(row.entry));
    },
    review,
  };
}
