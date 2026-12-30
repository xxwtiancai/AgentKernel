/*
 * Adapted from pingdotgg/t3code d162d2b47b5fcc405cb5aea78ade8af5dca27faf.
 * apps/server/src/orchestration-v2/DelegateLaunches.ts:30-42,99-139
 *
 * packages/shared/src/usageLimits.ts:41-55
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
/** @import { PressureState, ProviderPressure, PressureEvent, PressureFacts, PressureDecision, QuotaWindow } from "../agentkernel/pressure.js" */
import { id, uniqueIds } from "./graph.js";
import { canonical } from "./wire.js";

const OBSERVATION_MS = 30_000;
const MAX_RECOVERY_WINDOW = 24;
const BACKOFF_MS = 2_000;

/** @param {number} value */
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Invalid pressure count or timestamp");
  return value;
}

/** @param {string} account @returns {PressureState} */
export function createPressure(account) {
  id(account);
  return { account, sequence: 0, nowMs: 0, pressure: { phase: "healthy" }, last: null };
}

/** @param {PressureState} state */
function validate(state) {
  id(state.account);
  count(state.nowMs);
  count(state.sequence);
  if (state.sequence === 0 ? state.last !== null : typeof state.last !== "string") {
    throw new TypeError("Invalid pressure receipt");
  }
  const p = state.pressure;
  if (state.boundaryLaunch !== undefined && (count(state.boundaryLaunch) < 1 ||
      state.boundaryLaunch > state.sequence || p.phase === "healthy" || p.blockedUntil > state.nowMs)) {
    throw new RangeError("Invalid launch sequence");
  }
  if (p.phase === "healthy") return;
  if (p.phase !== "recovering" && p.phase !== "probing") throw new TypeError("Unknown pressure phase");
  if (count(p.limit) < 1 || p.limit >= MAX_RECOVERY_WINDOW || count(p.reducedAt) > state.nowMs ||
      count(p.blockedUntil) < p.reducedAt || count(p.nextAt) < p.reducedAt) {
    throw new RangeError("Invalid recovery window");
  }
}

/** @param {QuotaWindow} window @param {string | undefined} model */
function applies(window, model) {
  if (window.modelIds !== undefined) {
    uniqueIds(window.modelIds);
    return model !== undefined && window.modelIds.includes(model);
  }
  const prefix = "seven_day_";
  if (!window.id.startsWith(prefix)) return true;
  return model !== undefined && model.toLowerCase().replace(/[^a-z0-9]+/g, "_").includes(window.id.slice(prefix.length));
}

/** @param {PressureState} state @param {PressureFacts} facts @returns {PressureDecision} */
export function checkPressure(state, facts) {
  validate(state);
  if (facts.account !== state.account) return { allowed: false, reason: "account" };
  const now = count(facts.nowMs);
  if (now < state.nowMs) return { allowed: false, reason: "clock" };
  count(facts.recent);
  if (facts.model !== undefined) id(facts.model);
  if (facts.grantedAtMs !== undefined && count(facts.grantedAtMs) > now) throw new RangeError("Future checkout grant");
  const { windows = [] } = facts;
  if (!Array.isArray(windows)) throw new TypeError("Expected account windows");
  let deadline = 0;
  for (const window of windows) {
    id(window.id);
    if (window.account !== state.account) throw new RangeError("Wrong quota account");
    const until = window.untilMs === null ? Infinity : count(window.untilMs);
    if (applies(window, facts.model)) deadline = Math.max(deadline, until);
  }
  if (deadline === Infinity) return { allowed: false, reason: "quota" };
  if (deadline > now) return { allowed: false, reason: "quota", retryAtMs: deadline };

  const p = state.pressure;
  if (p.phase !== "healthy") {
    if (facts.recent >= p.limit) return { allowed: false, reason: "concurrency" };
    const checkout = facts.grantedAtMs === undefined ? 0 : count(facts.grantedAtMs + Math.ceil(BACKOFF_MS / p.limit));
    const retryAtMs = Math.max(p.blockedUntil, p.nextAt, checkout);
    if (retryAtMs > now) return { allowed: false, reason: "cooldown", retryAtMs };
  }
  return { allowed: true };
}

/** @param {PressureState} state @param {PressureEvent} event @returns {ProviderPressure} */
function transition(state, event) {
  const p = state.pressure;
  const now = event.nowMs;
  switch (event.kind) {
    case "probe":
      return p.phase === "healthy" ? { phase: "probing", limit: 1, reducedAt: now, blockedUntil: now, nextAt: now } : p;
    case "limited": {
      const until = count(event.untilMs === undefined ? now + BACKOFF_MS : event.untilMs);
      if (until < now) throw new RangeError("Expired pressure deadline");
      const recent = count(event.recent);
      const limit = p.phase === "healthy" ? MAX_RECOVERY_WINDOW : p.limit;
      const blockedUntil = Math.max(p.phase === "healthy" ? 0 : p.blockedUntil, until);
      const reduce = p.phase === "healthy" || now - p.reducedAt >= OBSERVATION_MS;
      return {
        phase: "recovering",
        limit: reduce ? Math.max(1, Math.min(limit - 1, recent - 2)) : limit,
        reducedAt: reduce ? now : p.reducedAt,
        blockedUntil,
        nextAt: Math.max(blockedUntil, p.phase === "healthy" ? 0 : p.nextAt),
      };
    }
    case "quota-opened":
      return p.phase === "recovering" ? { ...p, blockedUntil: Math.max(now, p.blockedUntil) } : { phase: "healthy" };
    case "launch":
      if (!checkPressure(state, event).allowed) throw new RangeError("Provider blocked");
      return p.phase === "healthy" ? p : { ...p, nextAt: count(now + Math.ceil(BACKOFF_MS / p.limit)) };
    case "success":
      if (event.launchSequence !== undefined && (count(event.launchSequence) < 1 || event.launchSequence > state.sequence)) {
        throw new RangeError("Unknown launch sequence");
      }
      if (count(event.launchedAtMs) > count(event.acceptedAtMs) || now - event.acceptedAtMs < OBSERVATION_MS) {
        throw new RangeError("Unconfirmed observation period");
      }
      if (p.phase === "healthy" || event.launchedAtMs < p.blockedUntil) return p;
      if (event.launchedAtMs === p.blockedUntil &&
          (state.boundaryLaunch === undefined || event.launchSequence !== state.boundaryLaunch)) return p;
      return p.limit >= MAX_RECOVERY_WINDOW - 1 ? { phase: "healthy" } : { ...p, limit: p.limit + 1 };
    default:
      throw new TypeError("Unknown pressure event");
  }
}

/** @param {PressureState} state @param {PressureEvent} event @returns {PressureState} */
export function updatePressure(state, event) {
  validate(state);
  if (state.account !== event.account || count(event.nowMs) < state.nowMs) throw new RangeError("Wrong account or stale clock");
  const sequence = count(event.sequence);
  const last = canonical(event);
  if (sequence === state.sequence && last === state.last) return state;
  if (sequence !== state.sequence + 1) throw new RangeError("Conflicting or missing pressure event");
  const pressure = transition(state, event);
  const next = { account: state.account, nowMs: event.nowMs, sequence, last, pressure };
  if (pressure.phase === "healthy" || event.kind === "limited" || event.kind === "quota-opened") return next;
  if (event.kind === "launch" && event.nowMs === pressure.blockedUntil) return { ...next, boundaryLaunch: sequence };
  if (state.boundaryLaunch === undefined || (event.kind === "success" &&
      event.launchedAtMs === pressure.blockedUntil && event.launchSequence === state.boundaryLaunch)) return next;
  return { ...next, boundaryLaunch: state.boundaryLaunch };
}
