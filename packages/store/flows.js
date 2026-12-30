/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { FlowActor, FlowAddress, FlowDefinition, FlowFields, FlowOptions, FlowReport, FlowSnapshot, FlowStart, FlowStep, FlowStore, FlowTicket } from "../agentkernel/flows.js" */
import { canonical } from "../core/wire.js";
import { id, uniqueIds } from "../core/graph.js";
import { resolveTransition } from "../core/routing.js";
import { checkJournal } from "./migration.js";
import { transaction } from "./transaction.js";

/** @typedef {{ step: FlowAddress, key?: string, claimant?: string, report?: FlowReport }} Work */
/** @typedef {{ start: FlowStart, status: FlowSnapshot["status"], reason?: string, outputs: FlowSnapshot["outputs"],
 *    visits: Record<string, number>, active: Work[], committed: Work[] }} Run */

/** @param {FlowFields | undefined} schema @param {unknown} value @param {boolean} [partial] */
export function checkFields(schema, value, partial = false) {
  if (!schema) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected structured data");
  for (const [key, type] of Object.entries(schema)) {
    if (Object.hasOwn(value, key) ? typeof Reflect.get(value, key) !== type : !partial) {
      throw new TypeError("Invalid field " + key);
    }
  }
}

/** @param {FlowDefinition} spec */
function validate(spec) {
  id(spec.id);
  id(spec.version);
  id(spec.initial);
  if (!Object.hasOwn(spec.states, spec.initial)) throw new Error("Missing initial state");
  /** @type {Map<string, string[]>} */
  const unlimited = new Map();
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
    if (step.maxLoops === undefined) unlimited.set(name, []);
    for (const edge of edges) {
      if (edge === undefined) continue;
      if (!edge || (edge.next !== undefined && !Object.hasOwn(spec.states, edge.next))) {
        throw new Error("Missing workflow target");
      }
      resolveTransition({ [name]: { id: name, on: { check: edge } } }, name, { outcome: "check" });
      let destination = edge.next;
      const exhausted = new Set();
      while (destination && spec.states[destination]?.maxLoops !== undefined) {
        if (exhausted.has(destination)) throw new Error("Unbounded workflow fallback cycle");
        exhausted.add(destination);
        destination = spec.states[destination].onMaxLoopsExceeded?.next;
      }
      if (destination) unlimited.get(name)?.push(destination);
    }
  }
  while (unlimited.size) {
    const size = unlimited.size;
    for (const [key, targets] of unlimited) {
      if (!targets.some(target => unlimited.has(target))) unlimited.delete(key);
    }
    if (unlimited.size === size) throw new Error("Unbounded workflow cycle");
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
  const conflict = !fault && reports.some(r => r.ending.outcome !== report.ending.outcome);
  /** @type {import("../agentkernel/routing.js").WorkflowTransition} */
  const route = conflict ? { kind: "unhandled", reason: "Conflicting parallel outcomes" } :
    resolveTransition(spec.states, name, report.ending, run.visits);
  const proposed = report.redo && resolveTransition(spec.states, name, report.ending);
  if (report.redo && (proposed?.kind !== "next" || fault || reports.length !== 1)) throw new Error("Invalid rework");
  if (!fault && (route.kind === "next" || route.kind === "terminal" && route.target.terminal === "done")) {
    const retained = Object.hasOwn(run.outputs, name) ? run.outputs[name] : {};
    const staged = Object.fromEntries(run.active.map(({ step, report }) => [step.item, report?.output ?? null]));
    run.outputs = { ...run.outputs, [name]: { ...retained, ...staged } };
  }
  run.committed.push(...run.active);
  run.active = [];
  if (route.kind === "next") enter(run, scope, spec.states[route.stateId],
    proposed?.kind === "next" && proposed.stateId === route.stateId ? report.redo : undefined);
  else if (route.kind === "terminal") {
    run.status = route.target.terminal;
    if (route.target.reason) run.reason = route.target.reason;
  } else {
    run.status = "failed";
    run.reason = route.reason;
  }
}

/** @param {Connection} db @param {string} scope @param {FlowOptions} [options] @returns {FlowStore} */
export function openFlows(db, scope, options) {
  return openFlowDriver(db, scope, options).flows;
}

/** @param {Connection} db @param {string} scope @param {FlowOptions} [options] */
export function openFlowDriver(db, scope, options = {}) {
  id(scope);
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_flows (key TEXT PRIMARY KEY, definition TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS agentkernel_flow_runs (key TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS agentkernel_flow_checkpoints (
      ticket TEXT PRIMARY KEY, plan TEXT NOT NULL, journal TEXT NOT NULL, revision INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agentkernel_flow_positions (
      scope TEXT PRIMARY KEY, generation INTEGER NOT NULL, revision INTEGER NOT NULL
    ) STRICT;`);
  const head = db.prepare("SELECT generation,revision FROM agentkernel_flow_positions WHERE scope=?");
  const { authority, verifyNonexecution } = options;
  const generation = authority ? authority().generation : 0;
  const access = canonical(scope);
  if (!Number.isSafeInteger(generation) || generation < (authority ? 1 : 0)) throw new Error("Invalid workflow writer");

  function position(adopt = false) {
    const latest = authority ? authority() : { generation: 0, revision: 0 };
    const bound = head.get(access);
    if (!bound || !Number.isSafeInteger(latest.revision) || latest.revision < 0 ||
        latest.generation !== generation || typeof bound.revision !== "number" ||
        bound.revision < latest.revision || typeof bound.generation !== "number" ||
        (bound.generation !== generation && (!adopt || bound.generation > generation ||
          latest.revision !== bound.revision))) {
      throw Object.assign(new Error("Stale workflow writer"), { code: "stale" });
    }
    if (bound.generation !== generation) {
      db.prepare("UPDATE agentkernel_flow_positions SET generation=? WHERE scope=?").run(generation, access);
    }
    return { generation, revision: bound.revision };
  }
  transaction(db, () => {
    db.prepare("INSERT OR IGNORE INTO agentkernel_flow_positions VALUES (?,?,0)").run(access, generation);
    position(true);
  });
  const advancePosition = db.prepare("UPDATE agentkernel_flow_positions SET revision=revision+1 WHERE scope=? AND generation=?");
  function increment() {
    if (Number(advancePosition.run(access, generation).changes) !== 1) throw new Error("Workflow authority changed");
  }
  const definition = db.prepare("SELECT definition FROM agentkernel_flows WHERE key=?");
  const insert = db.prepare("INSERT INTO agentkernel_flows VALUES (?,?)");
  const runs = db.prepare("SELECT data FROM agentkernel_flow_runs WHERE key=?");
  const create = db.prepare("INSERT INTO agentkernel_flow_runs VALUES (?,?)");
  const update = db.prepare("UPDATE agentkernel_flow_runs SET data=? WHERE key=?");
  const checkpoint = db.prepare("SELECT plan FROM agentkernel_flow_checkpoints WHERE ticket=?");

  /** @param {Work} entry @param {string} [plan] */
  function checkOwner({ step, key }, plan) {
    if (checkpoint.get(canonical({ step, key }))?.plan !== plan) throw new Error("Checkpoint owns workflow claim");
  }

  /** @param {Pick<FlowStart, "workflow" | "version">} start @returns {FlowDefinition} */
  function lookup({ workflow, version }) {
    const value = definition.get(canonical([scope, workflow, version]))?.definition;
    if (typeof value !== "string") throw new Error("Unknown workflow version");
    return JSON.parse(value);
  }
  /** @param {string} key @returns {Run} */
  function load(key) {
    position();
    const value = runs.get(canonical([scope, key]))?.data;
    if (typeof value !== "string") throw new Error("Unknown workflow run");
    return JSON.parse(value);
  }
  /** @param {Run} run */
  function save(run) {
    increment();
    if (Number(update.run(canonical(run), canonical([scope, run.start.id])).changes) !== 1) {
      throw new Error("Lost workflow run");
    }
  }
  /** @type {FlowStore} */
  const flows = {
    watermark: () => position(),
    define(definitionInput) {
      const encoded = canonical(definitionInput);
      const spec = JSON.parse(encoded);
      validate(spec);
      const key = canonical([scope, spec.id, spec.version]);
      return transaction(db, () => {
        position();
        const previous = definition.get(key);
        if (previous && previous.definition !== encoded) throw new Error("Workflow version conflict");
        if (previous) return "duplicate";
        increment();
        insert.run(key, encoded);
        return "applied";
      });
    },
    start(input) {
      const encoded = canonical(input);
      id(input.id);
      const key = canonical([scope, input.id]);
      return transaction(db, () => {
        position();
        if (runs.get(key)) {
          if (canonical(load(input.id).start) !== encoded) throw new Error("Workflow run conflict");
          return "duplicate";
        }
        const spec = lookup(input);
        checkFields(spec.inputFields, input.input);
        /** @type {Run} */
        const run = { start: input, status: "active", outputs: {}, visits: {}, active: [], committed: [] };
        enter(run, scope, spec.states[spec.initial]);
        increment();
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
    lookup(step, actor) {
      return transaction(db, () => {
        const run = load(step.run);
        const entry = run.active.find(work => canonical(work.step) === canonical(step));
        if (!entry?.key || entry.report) return;
        if (authorize(lookup(run.start).states[step.state], actor) !== entry.claimant) {
          throw new Error("Workflow worker changed");
        }
        return { step: entry.step, key: entry.key };
      });
    },
    reconcile(ticket, evidence, actor) {
      return transaction(db, () => {
        const { key, step } = ticket;
        id(key);
        const run = load(step.run);
        const entry = run.active.find(work => work.key === key);
        if (!entry || entry.report || canonical(step) !== canonical(entry.step) ||
          authorize(lookup(run.start).states[step.state], actor) !== entry.claimant) {
          throw new Error("Unknown workflow claim");
        }
        if (evidence === "unknown") return "held";
        if (evidence !== "not-started") throw new Error("Unsupported workflow evidence");
        checkOwner(entry);
        if (verifyNonexecution?.(structuredClone(ticket)) !== true) throw new Error("Unverified workflow nonexecution");
        // The host callback can attach a checkpoint in this transaction.
        checkOwner(entry);
        delete entry.key;
        delete entry.claimant;
        save(run);
        return "released";
      });
    },
    complete(ticket, report, actor) {
      return settle(ticket, report, actor);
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

  /** @param {FlowTicket} ticket @param {FlowReport} report @param {FlowActor} actor
   * @param {string} [plan] @returns {"applied" | "duplicate"} */
  function settle(ticket, report, actor, plan) {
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
      checkOwner(entry, plan);
      entry.report = report;
      advance(run, spec, scope);
      save(run);
      return "applied";
    });
  }

  /** @param {FlowAddress} step */
  function resultFields(step) {
    return lookup(step).states[step.state].resultFields;
  }
  return {
    flows, settle, resultFields,
    bump() {
      position();
      increment();
    },
  };
}
