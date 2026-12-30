/*
 * Adapted from pingdotgg/t3code d162d2b47b5fcc405cb5aea78ade8af5dca27faf
 * packages/client-runtime/src/load-balancing.ts, lines 4-46.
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
/** @import { EnvironmentKey, EnvironmentCandidate, PlacementScope, PlacementRequest, PlacementFacts, Placement, RemoteOperation, RemoteDispatch, RemoteAttempt, RemoteObservation, RemoteAuthority, RemoteDecision } from "../agentkernel/placement.js" */
import { id, uniqueIds } from "./graph.js";
import { canonical } from "./wire.js";

/** @param {number} value @param {number} [minimum] */
function ordinal(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError("Invalid placement version or time");
}

/** @param {EnvironmentKey} target */
function pairing({ environmentId, instance, pairGeneration }) {
  id(environmentId);
  id(instance);
  ordinal(pairGeneration, 1);
  return { environmentId, instance, pairGeneration };
}

/** @param {EnvironmentKey} a @param {EnvironmentKey} b */
function matches(a, b) {
  return a.environmentId === b.environmentId && a.instance === b.instance && a.pairGeneration === b.pairGeneration;
}

/** @param {PlacementScope} request */
function context({ scope, principal, project, provider }) {
  for (const value of [scope, principal, project, provider]) id(value);
  return { scope, principal, project, provider };
}

/** @param {EnvironmentCandidate} host @param {PlacementFacts} facts */
function score(host, facts) {
  const { resources, weight, receivedAt } = host;
  const sampledAt = receivedAt === undefined && facts.comparableClocks === true ? resources?.sampledAt : receivedAt;
  if (!resources || !Number.isFinite(weight) || weight <= 0 ||
      sampledAt === undefined || !Number.isSafeInteger(sampledAt) || sampledAt < 0 ||
      facts.nowMs - sampledAt > 15_000 || sampledAt - facts.nowMs > 5_000 ||
      (host.alwaysOn !== undefined && typeof host.alwaysOn !== "boolean")) return;
  const { cpuCount, cpuUtilization, totalMemoryBytes, availableMemoryBytes } = resources;
  if (!Number.isSafeInteger(cpuCount) || cpuCount <= 0 ||
      cpuUtilization === null || !Number.isFinite(cpuUtilization) || cpuUtilization < 0 || cpuUtilization >= 0.95 ||
      !Number.isSafeInteger(totalMemoryBytes) || totalMemoryBytes <= 0 ||
      !Number.isSafeInteger(availableMemoryBytes) || availableMemoryBytes > totalMemoryBytes) return;
  const memory = availableMemoryBytes / totalMemoryBytes;
  if (memory <= 0.05) return;
  const value = weight * cpuCount * (1 - cpuUtilization) * memory;
  if (Number.isFinite(value) && value > 0) return value;
}

/** @param {PlacementRequest} request @param {PlacementFacts} facts @returns {Placement} */
export function selectEnvironment(request, facts) {
  if (canonical(context(request)) !== canonical(context(facts))) return { kind: "denied", reason: "scope" };
  const { target, tags = [], capabilities = [] } = request;
  const { candidates, permitted, explicit, revision, policy = "always-on" } = facts;
  ordinal(revision);
  ordinal(facts.nowMs);
  if (!["always-on", "capacity"].includes(policy)) throw new TypeError("Invalid placement policy");
  uniqueIds(tags);
  uniqueIds(capabilities);
  uniqueIds(candidates.map(item => item.environmentId));
  uniqueIds(permitted.map(item => item.environmentId));
  const grants = new Map(permitted.map(item => [item.environmentId, pairing(item)]));
  if (target !== undefined || explicit !== undefined) {
    if (target === undefined || explicit === undefined || !matches(pairing(target), pairing(explicit))) {
      return { kind: "denied", reason: "explicit" };
    }
    const permit = grants.get(target.environmentId);
    if (!permit || !matches(permit, target)) return { kind: "denied", reason: "permission" };
    const candidate = candidates.find(item => item.environmentId === target.environmentId);
    if (!candidate) return { kind: "wait", reason: facts.complete === true ? "offline" : "incomplete" };
    if (!matches(pairing(candidate), target)) return { kind: "denied", reason: "pairing" };
  } else if (facts.complete !== true) return { kind: "wait", reason: "incomplete" };

  let selected;
  let bestScore = 0;
  let selectedStays = false;
  for (const candidate of candidates) {
    if (target && candidate.environmentId !== target.environmentId) continue;
    const permit = grants.get(candidate.environmentId);
    if (!permit || !matches(permit, pairing(candidate))) continue;
    if (candidate.connected !== true || !Number.isSafeInteger(candidate.heartbeatUntilMs) ||
        candidate.heartbeatUntilMs <= facts.nowMs) {
      if (target) return { kind: "wait", reason: "offline" };
      continue;
    }
    uniqueIds(candidate.tags);
    uniqueIds(candidate.capabilities);
    if (tags.some(tag => !candidate.tags.includes(tag)) ||
        capabilities.some(name => !candidate.capabilities.includes(name))) continue;
    const value = score(candidate, facts);
    if (value === undefined) continue;
    const stays = policy === "always-on" && candidate.alwaysOn !== false;
    if (stays === selectedStays ? value > bestScore : stays) {
      selected = permit;
      bestScore = value;
      selectedStays = stays;
    }
  }
  return selected ? { kind: "selected", revision, target: selected } : { kind: "wait", reason: "unavailable" };
}

/** @param {RemoteOperation} operation */
function binding(operation) {
  const { session, task, attempt, requestId, inputDigest } = operation;
  for (const value of [session, task, attempt, requestId]) id(value);
  if (typeof inputDigest !== "string" || !/^[a-f0-9]{64}$/.test(inputDigest)) throw new TypeError("Expected SHA-256");
  return { ...context(operation), session, task, attempt, requestId, inputDigest, target: pairing(operation.target) };
}

/** @param {RemoteOperation} operation @returns {RemoteAttempt} */
export function trackRemote(operation) {
  const original = binding(operation);
  return { key: canonical(original), operation: original, phase: "unknown", sequence: 0, receipt: null };
}

// Adapted from Lovecast Inc., Orca 8a238481 remote-dispatch-records.ts:40-65.
// MIT license in licenses/orca-MIT.txt.
/** @param {RemoteDispatch} report */
function settledForRetry({ status, workerState, taskSettledHere }) {
  const abandonedHere = 2;
  return status !== "circuit_broken" && (taskSettledHere === abandonedHere ||
    (workerState === null ? status === "failed" : ["failed", "stopped", "abandoned"].includes(workerState)));
}

/** @param {RemoteAttempt} state @param {RemoteObservation} observation
 * @param {RemoteAuthority} authority @returns {RemoteDecision} */
export function reconcileRemote(state, observation, authority) {
  const { sequence, connectionGeneration, kind } = observation;
  ordinal(sequence, 1);
  ordinal(connectionGeneration, 1);
  ordinal(state.sequence);
  if (authority.authorized !== true || canonical(binding(authority.operation)) !== state.key ||
      canonical(binding(state.operation)) !== state.key || observation.key !== state.key ||
      !matches(pairing(observation.target), state.operation.target) ||
      connectionGeneration !== authority.connectionGeneration) return { kind: "denied", next: state };
  if (!["missing", "running", "report"].includes(kind) || typeof observation.complete !== "boolean") {
    throw new TypeError("Invalid remote observation");
  }
  if (kind !== "missing") id(observation.remoteTask);
  const receipt = canonical(observation);
  if (sequence < state.sequence || connectionGeneration < (state.connectionGeneration ?? 0)) {
    return { kind: "late", next: state };
  }
  if (sequence === state.sequence) return { kind: state.receipt === receipt ? "duplicate" : "conflict", next: state };
  if (kind !== "missing" && state.remoteTask !== undefined && state.remoteTask !== observation.remoteTask) {
    return { kind: "conflict", next: state };
  }
  if (["complete", "retry", "circuit_broken"].includes(state.phase)) return { kind: "late", next: state };
  /** @type {RemoteAttempt} */
  const next = { ...state, sequence, connectionGeneration, receipt, phase: "unknown" };
  if (kind === "missing") return { kind: "unknown", next };
  const attached = { ...next, remoteTask: observation.remoteTask };
  if (!observation.complete) return { kind: "unknown", next: attached };
  if (kind === "running") {
    return { kind: state.attachedGeneration === connectionGeneration ? "duplicate" : "reattach",
      next: { ...attached, phase: "attached", attachedGeneration: connectionGeneration } };
  }
  const { status, workerState, taskSettledHere } = observation.dispatch;
  if (!["pending", "dispatched", "completed", "failed", "circuit_broken"].includes(status) ||
      (workerState !== null && !["pending", "running", "succeeded", "failed", "stopped", "abandoned"].includes(workerState)) ||
      ![0, 1, 2].includes(taskSettledHere)) throw new TypeError("Invalid remote dispatch record");
  if (status === "circuit_broken") return { kind: "circuit_broken", next: { ...attached, phase: "circuit_broken" } };
  if (status === "completed" || workerState === "succeeded") {
    if (status !== "completed" || (workerState !== null && workerState !== "succeeded") || taskSettledHere === 2) {
      return { kind: "unknown", next: attached };
    }
    return { kind: "complete", next: { ...attached, phase: "complete" } };
  }
  if (settledForRetry(observation.dispatch) && authority.writerFenced === true && authority.retryAuthorized === true) {
    return { kind: "retry", next: { ...attached, phase: "retry" } };
  }
  return { kind: "unknown", next: attached };
}
