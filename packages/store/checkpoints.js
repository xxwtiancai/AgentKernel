/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { FlowOptions, FlowTicket } from "../agentkernel/flows.js" */
/** @import { CheckpointPath, CheckpointPlan, CheckpointReply, CheckpointRequest, CheckpointStore, CheckpointWork } from "../agentkernel/checkpoints.js" */
import { createHash } from "node:crypto";
import { id, uniqueIds } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { checkFields, openFlowDriver } from "./flows.js";
import { transaction } from "./transaction.js";

/** @typedef {CheckpointRequest & CheckpointReply} Answer */
/** @typedef {{ history: Answer[] } & (
 *   { state: "ready" } | { state: "waiting", request: CheckpointRequest } |
 *   { state: "staged", writes: Record<string, unknown> }
 * )} Branch */
/** @typedef {{ branches: Branch[], finished: boolean }} Journal */

/** @param {CheckpointPlan} plan */
function indexPaths(plan) {
  id(plan.version);
  id(plan.outcome);
  if (!plan.channels || typeof plan.channels !== "object" || Array.isArray(plan.channels) ||
    !Array.isArray(plan.branches) || !plan.branches.length) throw new TypeError("Invalid checkpoint plan");
  for (const [channel, mode] of Object.entries(plan.channels)) {
    id(channel);
    if (mode !== "single" && mode !== "collect") throw new TypeError("Unknown channel merge rule");
  }
  const paths = new Map();
  for (const [index, { path, interrupts = [] }] of plan.branches.entries()) {
    if (!Array.isArray(path) || !path.length || !Array.isArray(interrupts)) {
      throw new TypeError("Invalid checkpoint path");
    }
    for (const frame of path) {
      id(frame.state);
      id(frame.item);
      if (!Number.isSafeInteger(frame.visit) || frame.visit < 1 || Object.keys(frame).length !== 3) {
        throw new TypeError("Invalid checkpoint frame");
      }
    }
    uniqueIds(interrupts.map(q => q.id));
    for (const question of interrupts) {
      if (!["string", "boolean", "number"].includes(question.type) || Object.keys(question).length !== 2) {
        throw new TypeError("Invalid interrupt");
      }
    }
    const name = canonical(path);
    if (paths.has(name)) throw new Error("Duplicate checkpoint branch");
    paths.set(name, index);
  }
  /** @param {CheckpointPath} path @returns {number} */
  return function locate(path) {
    const index = paths.get(canonical(path));
    if (index === undefined) throw new Error("Unknown checkpoint branch");
    return index;
  };
}

/** @param {CheckpointPlan} plan @param {Branch[]} branches */
function merge(plan, branches) {
  /** @type {Map<string, unknown[]>} */
  const channels = new Map();
  for (const branch of branches) {
    if (branch.state !== "staged") continue;
    for (const [name, value] of Object.entries(branch.writes)) {
      if (!Object.hasOwn(plan.channels, name)) throw new Error("Undeclared channel " + name);
      const values = channels.get(name) ?? [];
      if (values.length && plan.channels[name] === "single") throw new Error("Conflicting channel " + name);
      values.push(value);
      channels.set(name, values);
    }
  }
  return Object.fromEntries([...channels].map(([name, values]) =>
    [name, plan.channels[name] === "single" ? values[0] : values]));
}

/** @param {Connection} db @param {string} scope @param {FlowOptions} [options] @returns {CheckpointStore} */
export function openCheckpoints(db, scope, options) {
  const { flows, settle, resultFields, bump } = openFlowDriver(db, scope, options);
  const load = db.prepare("SELECT * FROM agentkernel_flow_checkpoints WHERE ticket=?");
  const insert = db.prepare("INSERT INTO agentkernel_flow_checkpoints VALUES (?,?,?,1)");
  const save = db.prepare(`UPDATE agentkernel_flow_checkpoints SET journal=?, revision=revision+1
    WHERE ticket=? AND revision=?`);

  return {
    attach(input, definition, currentActor) {
      const binding = canonical(input);
      const encoded = canonical(definition);
      /** @type {FlowTicket} */
      const ticket = JSON.parse(binding);
      /** @type {CheckpointPlan} */
      const plan = JSON.parse(encoded);
      id(ticket.key, "workflow claim");
      if (ticket.step.scope !== scope || ticket.step.version !== plan.version ||
          Object.keys(ticket).length !== 2) throw new Error("Checkpoint binding mismatch");
      const locate = indexPaths(plan);

      function authorize() {
        if (flows.read(ticket.step.run).status !== "active" ||
            flows.lookup(ticket.step, currentActor())?.key !== ticket.key) {
          throw new Error("Inactive checkpoint claim");
        }
      }

      /** @param {Journal} journal */
      function publish(journal) {
        if (journal.branches.some(b => b.state !== "staged")) throw new Error("Missing checkpoint branch");
        return settle(ticket, {
          ending: { outcome: plan.outcome }, output: merge(plan, journal.branches),
        }, currentActor(), encoded);
      }

      /** @param {boolean} [create] @returns {{ journal: Journal, revision: number }} */
      function read(create = false) {
        const row = load.get(binding);
        if (!row && create) {
          authorize();
          /** @type {Journal} */
          const journal = { branches: plan.branches.map(() => ({ state: "ready", history: [] })), finished: false };
          insert.run(binding, encoded, canonical(journal));
          bump();
          return { journal, revision: 1 };
        }
        if (!row || row.plan !== encoded || typeof row.journal !== "string" || typeof row.revision !== "number") {
          throw new Error("Missing or changed checkpoint plan");
        }
        /** @type {Journal} */
        const journal = JSON.parse(row.journal);
        if (journal.finished) {
          if (publish(journal) !== "duplicate") throw new Error("Inconsistent checkpoint publication");
        } else authorize();
        return { journal, revision: row.revision };
      }

      /** @param {Journal} journal @param {number} revision */
      function persist(journal, revision) {
        if (!journal.finished) {
          authorize();
          bump();
        }
        if (Number(save.run(canonical(journal), binding, revision).changes) !== 1) {
          throw new Error("Concurrent checkpoint write");
        }
        return /** @type {const} */ ("applied");
      }

      /** @param {number} index @param {number} ordinal @returns {CheckpointWork} */
      function cursor(index, ordinal) {
        const { path, interrupts } = plan.branches[index];
        const key = createHash("sha256").update(canonical([ticket, path, ordinal])).digest("hex");
        const next = interrupts?.[ordinal];
        return { key, path, ...(next && { next }) };
      }

      const schema = transaction(db, () => {
        read(true);
        const fields = resultFields(ticket.step);
        for (const name of Object.keys(fields ?? {})) {
          if (!Object.hasOwn(plan.channels, name) || plan.channels[name] !== "single") {
            throw new TypeError("Required result field needs a single channel: " + name);
          }
        }
        return fields;
      });
      return {
        read() {
          return transaction(db, () => {
            const { journal } = read();
            /** @type {CheckpointWork[]} */
            const ready = [];
            /** @type {CheckpointRequest[]} */
            const waiting = [];
            /** @type {CheckpointPath[]} */
            const staged = [];
            for (const [i, branch] of journal.branches.entries()) {
              if (branch.state === "ready") ready.push(cursor(i, branch.history.length));
              else if (branch.state === "waiting") waiting.push(branch.request);
              else staged.push(plan.branches[i].path);
            }
            return structuredClone({ ready, waiting, staged, finished: journal.finished });
          });
        },
        record(work, write) {
          const target = canonical(work);
          const index = locate(work.path);
          return transaction(db, () => {
            const { journal, revision } = read();
            const branch = journal.branches[index];
            const old = branch.history.findIndex(answer => answer.key === work.key);
            const expected = cursor(index, old === -1 ? branch.history.length : old);
            if (canonical(expected) !== target) throw new Error("Unknown checkpoint segment");
            if (old !== -1 || branch.state !== "ready") return "duplicate";
            if (typeof write !== "function" || Object.prototype.toString.call(write) !== "[object Function]") {
              throw new TypeError("Expected a synchronous checkpoint write");
            }
            const history = branch.history;
            const result = transaction(db, () => write(structuredClone({ ...expected, history })));
            const body = JSON.parse(canonical(result));
            if (expected.next) {
              const { key, path, next } = expected;
              journal.branches[index] = { state: "waiting", history, request: { key, path, ...next, body } };
            } else {
              if (!body || typeof body !== "object" || Array.isArray(body)) throw new TypeError("Expected channel writes");
              journal.branches[index] = { state: "staged", history, writes: body };
              const partial = journal.branches.some(b => b.state !== "staged");
              checkFields(schema, merge(plan, journal.branches), partial);
            }
            return persist(journal, revision);
          });
        },
        resume(replies) {
          canonical(replies);
          if (!Array.isArray(replies) || !replies.length) throw new TypeError("Expected interrupt replies");
          uniqueIds(replies.map(reply => reply.key));
          return transaction(db, () => {
            const { journal, revision } = read();
            let changed = false;
            for (const { key, path, id, value } of replies) {
              const index = locate(path);
              const branch = journal.branches[index];
              const previous = branch.history.find(answer => answer.key === key);
              if (previous) {
                if (previous.id !== id || previous.value !== value) throw new Error("Conflicting interrupt answer");
                continue;
              }
              if (branch.state !== "waiting" || branch.request.key !== key || branch.request.id !== id) {
                throw new Error("Unknown checkpoint interrupt");
              }
              if (typeof value !== branch.request.type) throw new TypeError("Wrong interrupt answer type");
              const history = [...branch.history, { ...branch.request, value }];
              journal.branches[index] = { state: "ready", history };
              changed = true;
            }
            return changed ? persist(journal, revision) : "duplicate";
          });
        },
        finish() {
          return transaction(db, () => {
            const { journal, revision } = read();
            if (journal.finished) return "duplicate";
            if (publish(journal) !== "applied") throw new Error("Unexpected checkpoint publication");
            journal.finished = true;
            return persist(journal, revision);
          });
        },
      };
    },
  };
}
