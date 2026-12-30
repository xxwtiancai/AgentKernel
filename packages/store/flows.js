/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { FlowActor, FlowAddress, FlowDefinition, FlowFields, FlowReport, FlowSnapshot, FlowStart, FlowStep, FlowStore } from "../agentkernel/flows.js" */
import { canonical } from "../core/wire.js";
import { id, uniqueIds } from "../core/graph.js";
import { resolveTransition } from "../core/routing.js";
import { checkJournal } from "./migration.js";
import { transaction } from "./transaction.js";

/** @typedef {{ step: FlowAddress, key?: string, claimant?: string, report?: FlowReport }} Work */
/** @typedef {{ start: FlowStart, status: FlowSnapshot["status"], reason?: string, outputs: FlowSnapshot["outputs"],
 *    visits: Record<string, number>, active: Work[], committed: Work[] }} Run */

/** @param {FlowFields | undefined} schema @param {unknown} value */
function checkFields(schema, value) {
  if (!schema) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected structured data");
  for (const [key, type] of Object.entries(schema)) {
    if (!Object.hasOwn(value, key) || typeof Reflect.get(value, key) !== type) throw new TypeError("Invalid field " + key);
  }
}

/** @param {FlowDefinition} spec */
function validate(spec) {
  id(spec.id);
  id(spec.version);
  id(spec.initial);
  if (!Object.hasOwn(spec.states, spec.initial)) throw new Error("Missing initial state");
  for (const [name, step] of Object.entries(spec.states)) {
    id(name);
    id(step.worker);
    if (step.id !== name || !step.on || typeof step.on !== "object" || Array.isArray(step.on)) {
      throw new TypeError("Invalid workflow step");
    }
    if (step.items !== undefined) {
      uniqueIds(step.items);
      if (!step.items.length || step.approval) throw new TypeError("Invalid item list");
    }
    if (step.approval !== undefined && typeof step.approval !== "boolean") throw new TypeError("Invalid approval");
    if (step.maxLoops !== undefined && (!Number.isSafeInteger(step.maxLoops) || step.maxLoops < 1)) {
      throw new RangeError("Invalid workflow visit limit");
    }
    const edges = [...Object.values(step.on), step.onError, step.onSkipped, step.onTimeout, step.onMaxLoopsExceeded];
    for (const edge of edges) {
      if (edge === undefined) continue;
      if (!edge || (edge.next !== undefined && !Object.hasOwn(spec.states, edge.next))) {
        throw new Error("Missing workflow target");
      }
      resolveTransition({ [name]: { id: name, on: { check: edge } } }, name, { outcome: "check" });
    }
  }
  for (const fields of [spec.inputFields, ...Object.values(spec.states).map(s => s.resultFields)]) {
    if (fields === undefined) continue;
    if (!fields || typeof fields !== "object" || Array.isArray(fields) ||
      Object.values(fields).some(v => !["string", "number", "boolean"].includes(v))) throw new TypeError("Invalid field schema");
  }
}

/** @param {FlowStep} step @param {FlowActor} actor */
function authorize(step, actor) {
  id(actor.instance);
  if (actor.authorized !== true || actor.principal !== step.worker || !Number.isSafeInteger(actor.generation) ||
    actor.generation < 1 || (step.approval && actor.human !== true)) throw new Error("Unauthorized workflow action");
  return canonical([actor.principal, actor.instance, actor.generation, actor.human === true]);
}

/** @param {Run} run @param {string} scope @param {FlowStep} state @param {readonly string[]} [redo] */
function enter(run, scope, state, redo) {
  const items = state.items ?? [state.id];
  if (redo) {
    uniqueIds(redo);
    if (!redo.length || !state.items || !Object.hasOwn(run.outputs, state.id) ||
      redo.some(item => !items.includes(item))) throw new Error("Unknown rework item");
  }
  const visit = (Object.hasOwn(run.visits, state.id) ? run.visits[state.id] : 0) + 1;
  run.visits = { ...run.visits, [state.id]: visit };
  const { id: key, workflow, version } = run.start;
  run.active = (redo ?? items).map(item => ({
    step: { scope, run: key, workflow, version, item, visit, state: state.id },
  }));
}

/** @param {Run} run @param {FlowDefinition} spec @param {string} scope */
function advance(run, spec, scope) {
  if (run.active.some(entry => !entry.report)) return;
  const name = run.active[0].step.state;
  const reports = run.active.map(entry => /** @type {FlowReport} */ (entry.report));
  const fault = reports.find(r => r.ending.engineResult !== undefined);
  const report = fault ?? reports[0];
  if (!fault && reports.some(r => r.ending.outcome !== report.ending.outcome)) {
    throw new Error("Conflicting parallel outcomes");
  }
  const route = resolveTransition(spec.states, name, report.ending, run.visits);
  if (report.redo && (route.kind !== "next" || fault || reports.length !== 1)) throw new Error("Invalid rework");
  if (!fault && route.kind !== "unhandled") {
    const retained = Object.hasOwn(run.outputs, name) ? run.outputs[name] : {};
    const staged = Object.fromEntries(run.active.map(({ step, report }) => [step.item, report?.output ?? null]));
    run.outputs = { ...run.outputs, [name]: { ...retained, ...staged } };
  }
  run.committed.push(...run.active);
  run.active = [];
  if (route.kind === "next") enter(run, scope, spec.states[route.stateId], report.redo);
  else if (route.kind === "terminal") {
    run.status = route.target.terminal;
    if (route.target.reason) run.reason = route.target.reason;
  } else {
    run.status = "failed";
    run.reason = route.reason;
  }
}

/** @param {Connection} db @param {string} scope @returns {FlowStore} */
export function openFlows(db, scope) {
  id(scope);
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_flows (key TEXT PRIMARY KEY, definition TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS agentkernel_flow_runs (key TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;`);
  const definition = db.prepare("SELECT definition FROM agentkernel_flows WHERE key=?");
  const insert = db.prepare("INSERT INTO agentkernel_flows VALUES (?,?)");
  const runs = db.prepare("SELECT data FROM agentkernel_flow_runs WHERE key=?");
  const create = db.prepare("INSERT INTO agentkernel_flow_runs VALUES (?,?)");
  const update = db.prepare("UPDATE agentkernel_flow_runs SET data=? WHERE key=?");

  /** @param {FlowStart} start @returns {FlowDefinition} */
  function lookup({ workflow, version }) {
    const value = definition.get(canonical([scope, workflow, version]))?.definition;
    if (typeof value !== "string") throw new Error("Unknown workflow version");
    return JSON.parse(value);
  }
  /** @param {string} key @returns {Run} */
  function load(key) {
    const value = runs.get(canonical([scope, key]))?.data;
    if (typeof value !== "string") throw new Error("Unknown workflow run");
    return JSON.parse(value);
  }
  /** @param {Run} run */
  function save(run) {
    if (Number(update.run(canonical(run), canonical([scope, run.start.id])).changes) !== 1) {
      throw new Error("Lost workflow run");
    }
  }
  return {
    define(definitionInput) {
      const encoded = canonical(definitionInput);
      const spec = JSON.parse(encoded);
      validate(spec);
      const key = canonical([scope, spec.id, spec.version]);
      return transaction(db, () => {
        const previous = definition.get(key);
        if (previous && previous.definition !== encoded) throw new Error("Workflow version conflict");
        if (previous) return "duplicate";
        insert.run(key, encoded);
        return "applied";
      });
    },
    start(input) {
      const encoded = canonical(input);
      id(input.id);
      const key = canonical([scope, input.id]);
      return transaction(db, () => {
        if (runs.get(key)) {
          if (canonical(load(input.id).start) !== encoded) throw new Error("Workflow run conflict");
          return "duplicate";
        }
        const spec = lookup(input);
        checkFields(spec.inputFields, input.input);
        /** @type {Run} */
        const run = { start: input, status: "active", outputs: {}, visits: {}, active: [], committed: [] };
        enter(run, scope, spec.states[spec.initial]);
        create.run(key, canonical(run));
        return "applied";
      });
    },
    read(key) {
      const { start, status, reason, outputs, active } = load(key);
      const pending = status === "active" ? active.filter(item => !item.key).map(item => item.step) : [];
      const inflight = active.filter(item => item.key && !item.report).map(item => item.step);
      return { ...start, status, ...(reason && { reason }), outputs, pending, inflight };
    },
    claim(step, actor) {
      if (db.isTransaction) throw new Error("Wait for the outermost workflow commit");
      return transaction(db, () => {
        const run = load(step.run);
        const entry = run.active.find(item => canonical(item.step) === canonical(step));
        if (!entry || entry.key || run.status !== "active") return;
        entry.claimant = authorize(lookup(run.start).states[step.state], actor);
        const key = db.prepare("SELECT lower(hex(randomblob(16))) AS id").get()?.id;
        if (typeof key !== "string") throw new Error("No workflow claim");
        entry.key = key;
        save(run);
        return { step: entry.step, key };
      });
    },
    complete(ticket, report, actor) {
      const encoded = canonical(report);
      const { step, key } = ticket;
      id(key);
      return transaction(db, () => {
        const run = load(step.run);
        const spec = lookup(run.start);
        const entry = [...run.active, ...run.committed].find(work => work.key === key);
        if (!entry || canonical(entry.step) !== canonical(step)) throw new Error("Unknown workflow claim");
        const state = spec.states[step.state];
        if (authorize(state, actor) !== entry.claimant) throw new Error("Workflow worker changed");
        if (entry.report) {
          if (canonical(entry.report) !== encoded) throw new Error("Conflicting workflow report");
          return "duplicate";
        }
        if (run.status !== "active") throw new Error("Closed workflow run");
        resolveTransition(spec.states, step.state, report.ending, run.visits);
        if (report.ending.engineResult === undefined) checkFields(state.resultFields, report.output);
        if (report.redo && (state.items || report.ending.engineResult !== undefined)) throw new Error("Invalid rework");
        entry.report = report;
        advance(run, spec, scope);
        save(run);
        return "applied";
      });
    },
    cancel(key, reason) {
      id(reason);
      return transaction(db, () => {
        const run = load(key);
        if (run.status === "cancelled" && run.reason === reason) return "duplicate";
        if (run.status !== "active") throw new Error("Workflow already closed");
        run.status = "cancelled";
        run.reason = reason;
        save(run);
        return "applied";
      });
    },
  };
}
