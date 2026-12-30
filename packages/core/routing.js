// Adapted from getpaseo/paseo 45e16b0b7e6ab5f51d3eb2784b25d0cab395990c,
// packages/workflows/src/internal/{machine.ts:63-154,routes.ts:4-20}.
// Copyright (c) 2025-present Mohamed Boudra. Apache-2.0, see tests/origin/g5/PASEO-LICENSE.txt.
// Changes: plain data checks, own state/count keys, iterative loop guards and copied terminal data.
/** @import {WorkflowEnding, WorkflowRouteStep, WorkflowTarget, WorkflowRoutes, WorkflowTransition} from "../agentkernel/routing.js" */
import { id } from "./graph.js";
import { canonical } from "./wire.js";

const controls = {
  error: ["onError", "failed and has no on_error route"],
  timed_out: ["onTimeout", "timed out and has no on_timeout route"],
  skipped: ["onSkipped", "was skipped and has no on_skipped route"],
  max_loops_exceeded: ["onMaxLoopsExceeded", "reached its loop limit and has no on_max_loops_exceeded route"],
};

/** @param {WorkflowEnding} ending */
function checkEnding(ending) {
  canonical(ending);
  if (!ending || typeof ending !== "object" || Object.keys(ending).length !== 1) {
    throw new TypeError("Expected one workflow ending");
  }
  if (Object.hasOwn(ending, "outcome")) {
    id(/** @type {string} */ (ending.outcome), "workflow outcome");
  } else if (!Object.hasOwn(ending, "engineResult") || typeof ending.engineResult !== "string" ||
      !Object.hasOwn(controls, ending.engineResult)) throw new TypeError("Unknown workflow ending");
}

/** @param {WorkflowRouteStep} step @param {WorkflowEnding} ending @returns {WorkflowTarget | undefined} */
function routeFor(step, ending) {
  if (ending.outcome !== undefined) {
    const { on } = step;
    if (Object.hasOwn(on, ending.outcome)) return on[ending.outcome];
    return Object.hasOwn(on, "*") ? on["*"] : undefined;
  }
  const field = /** @type {"onError" | "onTimeout" | "onSkipped" | "onMaxLoopsExceeded"} */ (controls[ending.engineResult][0]);
  return Object.hasOwn(step, field) ? step[field] : undefined;
}

/** @param {string} stepId @param {WorkflowEnding} ending @returns {WorkflowTransition} */
function unhandled(stepId, ending) {
  const reason = ending.outcome !== undefined
    ? 'unhandled outcome "' + ending.outcome + '" on step "' + stepId + '"'
    : 'step "' + stepId + '" ' + controls[ending.engineResult][1];
  return { kind: "unhandled", reason };
}

/** @param {WorkflowRoutes} states @param {string} stateId */
function state(states, stateId) {
  if (!Object.hasOwn(states, stateId)) return;
  const step = states[stateId];
  if (!step || step.id !== stateId || !step.on || typeof step.on !== "object" || Array.isArray(step.on)) {
    throw new TypeError("Invalid workflow state");
  }
  return step;
}

/** @param {WorkflowRoutes} states @param {string} currentStateId @param {WorkflowEnding} ending
 * @param {Readonly<Record<string, number>>} [loopCounts] @returns {WorkflowTransition} */
export function resolveTransition(states, currentStateId, ending, loopCounts = {}) {
  id(currentStateId, "workflow state");
  checkEnding(ending);
  const current = state(states, currentStateId);
  let target = current && routeFor(current, ending);
  if (target === undefined) return unhandled(currentStateId, ending);
  const visited = new Set();
  for (;;) {
    if (!target || typeof target !== "object" || Array.isArray(target) ||
        Object.hasOwn(target, "terminal") === Object.hasOwn(target, "next")) {
      throw new TypeError("Invalid workflow target");
    }
    if (target.terminal !== undefined) {
      if (!["done", "failed", "cancelled"].includes(target.terminal) ||
          Object.keys(target).some(key => !["terminal", "reason", "outputs"].includes(key)) ||
          target.outputs !== undefined && (!target.outputs || typeof target.outputs !== "object" || Array.isArray(target.outputs))) {
        throw new TypeError("Invalid workflow terminal");
      }
      if (target.reason !== undefined) id(target.reason, "terminal reason");
      return { kind: "terminal", target: JSON.parse(canonical(target)) };
    }
    if (Object.keys(target).length !== 1) throw new TypeError("Invalid next state");
    id(target.next, "next state");
    const next = state(states, target.next);
    if (!next) return { kind: "unhandled", reason: 'unknown state "' + target.next + '"' };
    const count = Object.hasOwn(loopCounts, next.id) ? loopCounts[next.id] : 0;
    if (!Number.isSafeInteger(count) || count < 0 ||
        next.maxLoops !== undefined && (!Number.isSafeInteger(next.maxLoops) || next.maxLoops < 1)) {
      throw new RangeError("Invalid workflow loop count");
    }
    if (next.maxLoops === undefined || count < next.maxLoops) return { kind: "next", stateId: next.id };
    if (!Object.hasOwn(next, "onMaxLoopsExceeded") || next.onMaxLoopsExceeded === undefined || visited.has(next.id)) {
      return unhandled(next.id, { engineResult: "max_loops_exceeded" });
    }
    visited.add(next.id);
    target = next.onMaxLoopsExceeded;
  }
}
