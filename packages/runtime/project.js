/** @import { Action, Snapshot } from "../agentkernel/coordination.js" */
/** @import { Facts } from "../agentkernel/domain.js" */
/** @import { Project, ProjectFact, ProjectOptions, ProjectResult } from "../agentkernel/project.js" */
import { DatabaseSync } from "node:sqlite";
import { id, uniqueIds } from "../core/graph.js";
import { active } from "../core/membership.js";
import { canonical, decodeEvent } from "../core/wire.js";
import { openStore, transaction } from "../store/sqlite.js";

const host = "@host";
const commands = new Set(["submit", "post", "retry", "stop", "handoff", "park", "report",
  "tick", "release", "receipt", "redeliver", "stopped", "verdict", "subscribe", "unsubscribe"]);

/** @param {string} file @param {ProjectOptions} options @returns {Project} */
export function openProject(file, { scope, context, execute, acceptAnswer, pool }) {
  id(file, "database file");
  id(scope, "scope");
  if (file === ":memory:" || typeof execute !== "function" || !context) throw new TypeError("Invalid project");
  const db = new DatabaseSync(file);
  /** @type {ReturnType<typeof openStore>} */
  let store;
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    store = openStore(db, scope, { pool });
  } catch (error) {
    db.close();
    throw error;
  }
  let running = 0;
  let closed = false;

  /** @param {string} principal @param {string} namespace */
  function authority(principal, namespace) {
    const { graph, generation, reviews, subscriptions } = store.read();
    const live = typeof context === "function" ? context(graph) : context;
    const { capacity, nowMs, owners, roster } = live;
    uniqueIds(owners);
    const member = roster && active(roster, principal);
    const targets = Object.fromEntries(Object.entries(live.targets).map(([name, target]) =>
      [name, { ...target, instance: target.instance ?? (roster && active(roster, name)?.instance) ?? name }]));
    if (Object.hasOwn(targets, host) || principal !== host && !Object.hasOwn(targets, principal)) {
      throw new Error("Unknown or reserved project member");
    }
    /** @type {Facts} */
    const facts = { mode: "L3", namespace, principal, instance: principal === host ? host : targets[principal].instance,
      generation, authorized: true, policy: "project", targets, capacity, nowMs,
      ...(roster && { roster }), ...(member && { memberGeneration: member.generation }) };
    return { graph, owners, facts, reviews, subscriptions };
  }

  /** @type {Project["read"]} */
  function read() {
    return transaction(db, () => {
      const { graph, facts, reviews, subscriptions } = authority(host, "project");
      const late = store.history({ ...facts, mode: "L2" }).flatMap(({ event }) =>
        event.fact.kind === "report" ? [event.fact] : []);
      return { ...graph, late, reviews, ...(subscriptions && { subscriptions }) };
    });
  }

  /** @param {string} actor @param {string} key @param {ProjectFact} fact @param {string} namespace */
  function write(actor, key, fact, namespace) {
    const { graph, owners, facts } = authority(actor, namespace);
    const registered = (/** @type {string} */ member) => Object.hasOwn(facts.targets, member);
    if ((fact.kind === "submit" && (!owners.includes(actor) || !registered(fact.to))) ||
        (fact.kind === "subscribe" && !registered(fact.source)) ||
        (fact.kind === "handoff" && (!owners.includes(fact.to) || !registered(fact.to))) ||
        (fact.kind === "park" && fact.open.some(item => !registered(item.to))) ||
        (fact.kind === "post" && !registered(fact.mail.to))) throw new Error("Unauthorized project operation");
    const decision = store.apply({ schema: 2, scope, actor, id: key, fact }, facts, graph.revision);
    if (decision.outcome === "conflict") throw Object.assign(new Error("Conflicting command"), { code: "conflict" });
    if (acceptAnswer && (fact.kind === "post" || fact.kind === "report") && decision.outcome === "applied") {
      const previous = new Set(graph.mail.map(m => m.id));
      for (const answer of decision.next.graph.mail) {
        if (answer.kind !== "answer" || previous.has(answer.id)) continue;
        const task = graph.tasks.find(t => t.id === answer.task);
        if (!task || acceptAnswer(task, answer) !== true) throw new Error("Answer refused");
      }
    }
    return decision.outcome;
  }

  function advance() {
    const { graph, facts, subscriptions } = authority(host, "project.tick");
    const queued = subscriptions?.batches.some(batch => batch.state === "pending" && !batch.awaiting);
    if (!queued && (graph.attempts.filter(a => a.grant).length >= facts.capacity ||
        !graph.tasks.some(task => task.status === "ready"))) return;
    store.apply({ schema: 2, scope, actor: host, id: String(graph.revision), fact: { kind: "tick" } }, facts);
  }

  /** @type {Project["send"]} */
  function send(actor, key, fact) {
    const event = decodeEvent({ schema: 2, scope, actor, id: key, fact });
    if (!commands.has(event.fact.kind)) throw new TypeError("Unsupported project command");
    return transaction(db, () => {
      const outcome = write(actor, key, /** @type {ProjectFact} */ (event.fact), "project.input");
      if (outcome === "applied" && event.fact.kind !== "tick") advance();
      return outcome;
    });
  }

  /** @param {Action} action @param {ProjectResult} result @param {Snapshot} snapshot */
  function settle(action, result, snapshot) {
    const { intent, sendGeneration } = action;
    const key = canonical([action.id, sendGeneration ?? 0]);
    if (result.kind === "receipt") {
      const original = intent.kind === "inspect" ? intent.original : action.id;
      const generation = snapshot.pending.find(a => a.id === original)?.sendGeneration;
      return write(host, key, { ...result, action: original,
        ...(generation !== undefined && { sendGeneration: generation }) }, "project.transport");
    }
    if ((intent.kind !== "start" && intent.kind !== "resume") ||
        (result.kind !== "report" && result.kind !== "park")) throw new TypeError("Expected a transport receipt");
    const { target, attempt, grant } = intent;
    const outcome = write(target, key, { ...result, attempt, grant }, "project.worker");
    if (outcome === "applied" && result.kind === "report") {
      write(host, key, { kind: "release", grant }, "project.release");
    }
    return outcome;
  }

  /** @type {Project["run"]} */
  async function run(actionId) {
    const { facts, graph, owners } = authority(host, "project");
    const pending = graph.pending.find(item => item.id === actionId);
    if (!pending || pending.state !== "ready") return false;
    if (pending.intent.kind === "start" || pending.intent.kind === "resume") {
      const { task } = pending.intent;
      const work = graph.tasks.find(item => item.id === task);
      if (!work || !Object.hasOwn(facts.targets, work.owner) ||
          (!work.parentAttempt && !work.notice && !owners.includes(work.owner))) return false;
    }
    const action = store.claim(actionId, facts);
    if (!action) return false;
    running++;
    try {
      const state = read();
      try {
        const response = await execute(structuredClone(action), structuredClone(state));
        /** @type {ProjectResult} */
        const result = JSON.parse(canonical(response));
        if (!result || typeof result !== "object" || ["action", "attempt", "grant", "sendGeneration"].some(
          key => Object.hasOwn(result, key))) throw new TypeError("Expected an unbound project result");
        transaction(db, () => {
          const { target } = action.intent;
          const current = authority(host, "project").facts;
          const before = facts.roster && active(facts.roster, target);
          const after = current.roster && active(current.roster, target);
          if (!Object.hasOwn(current.targets, target) || current.targets[target].instance !== facts.targets[target].instance ||
              before?.generation !== after?.generation) {
            throw Object.assign(new Error("Project endpoint changed"), { code: "stale" });
          }
          if (settle(action, result, state) === "applied") advance();
        });
      } catch (error) {
        transaction(db, () => settle(action, { kind: "receipt", evidence: "unknown" }, state));
        throw error;
      }
      return true;
    } finally {
      running--;
    }
  }

  function idle() {
    if (running) throw new Error("Finish running callbacks first");
  }

  return {
    send, read, run,
    async drain(limit = 1000) {
      if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid action limit");
      let count = 0;
      while (count < limit) {
        const before = count;
        for (const action of store.read().graph.pending) {
          if (action.state === "ready" && await run(action.id)) count++;
          if (count === limit) break;
        }
        if (before === count) break;
      }
      return count;
    },
    recover() {
      idle();
      const { facts } = authority(host, "project");
      store.recover({ ...facts, mode: "L2" });
      return read();
    },
    close() {
      if (closed) return;
      idle();
      store.close();
      db.close();
      closed = true;
    },
  };
}
