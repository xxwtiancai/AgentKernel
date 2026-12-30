/*
 * Adapted from pingdotgg/t3code d162d2b47b5fcc405cb5aea78ade8af5dca27faf.
 * apps/server/src/orchestration-v2/Orchestrator.ts:18675-18854.
 *
 * MIT License
 *
 * Copyright (c) 2026 T3 Tools Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
/** @import { CohortFacts, CompletionPlan } from "../agentkernel/cohort.js" */
import { id, uniqueIds } from "./graph.js";

const incomplete = Object.freeze({ kind: "unknown", reason: "incomplete" });
const stale = Object.freeze({ kind: "unknown", reason: "stale" });
const unchanged = Object.freeze({ kind: "suppress", state: "unchanged" });
const disposed = Object.freeze({ kind: "suppress", state: "disposed" });
const delay = Object.freeze({ kind: "delay" });

/** @param {number} value */
function generation(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value === Number.MAX_SAFE_INTEGER) {
    throw new RangeError("Invalid completion generation");
  }
}

/** @param {CohortFacts} facts @returns {CompletionPlan} */
export function planCompletion(facts) {
  const { complete, pending, applied, task, parent, archived, deleted } = facts;
  if (complete !== true || !Array.isArray(pending) || !Array.isArray(applied) ||
      pending.length !== applied.length || new Set(pending).size !== pending.length ||
      pending.some((key, i) => typeof key !== "string" || !key.trim() || key !== applied[i])) return incomplete;
  if (typeof archived !== "boolean" || typeof deleted !== "boolean" ||
      !["always", "settled_only"].includes(task.wake) ||
      !["unobserved", "pending", "claimed", "acknowledged", "delivered", "disposed"].includes(task.delivery)) {
    throw new TypeError("Invalid completion facts");
  }
  id(task.id);
  if (task.parent !== null) id(task.parent);
  if (parent === undefined) return incomplete;
  if (parent) {
    id(parent.id);
    if (task.parent !== parent.id) return stale;
    if (typeof parent.live !== "boolean" || typeof parent.open !== "boolean" || parent.batch === undefined) {
      return incomplete;
    }
    generation(parent.nextGeneration);
  }
  if (["acknowledged", "delivered", "disposed"].includes(task.delivery)) return unchanged;
  if (parent === null || archived || deleted || !parent.open) return disposed;
  if (task.wake === "settled_only" && parent.live) return unchanged;
  const { batch } = parent;
  if (batch === null) {
    return Object.freeze({ kind: "reserve", generation: parent.nextGeneration, tasks: Object.freeze([task.id]) });
  }
  const { record, run, message, tasks } = batch;
  if (record === undefined || run === undefined || !tasks?.length) return incomplete;
  id(message);
  generation(batch.generation);
  uniqueIds(tasks);
  if (batch.generation >= parent.nextGeneration || (record && record.id !== message)) return stale;
  if (record && record.run !== null) id(record.run);
  if (run !== null) {
    id(run.id);
    if (run.input !== null) id(run.input);
    if (typeof run.queued !== "boolean") return incomplete;
    if (record?.run !== run.id) return stale;
    if (!run.queued || run.input !== message) return delay;
  }
  return Object.freeze({ kind: "merge", generation: batch.generation, message,
    tasks: Object.freeze([...new Set([...tasks, task.id])]), offer: run === null });
}
