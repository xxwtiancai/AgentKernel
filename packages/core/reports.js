/** @import { BoundReport, ReportAuthority, ReportBinding, ReportDecision } from "../agentkernel/reports.js" */
import { id } from "./graph.js";
import { canonical } from "./wire.js";

/** @param {ReportBinding} value */
function binding(value) {
  const key = canonical(value);
  for (const name of [value.scope, value.operation, value.attempt, value.instance, value.grant, value.version]) id(name);
  if (Object.keys(value).length !== 7 || !Number.isSafeInteger(value.generation) || value.generation < 0) {
    throw new TypeError("Invalid report binding");
  }
  return key;
}

/** @param {string} previous @param {string} incoming */
export function replayResult(previous, incoming) {
  return previous === incoming ? "duplicate" : "conflict";
}

/** @param {BoundReport} report @param {ReportAuthority} authority @returns {ReportDecision} */
export function assessReport(report, authority) {
  if (authority.authorized !== true) return "denied";
  if (authority.current === null) return "unknown";
  const expected = binding(authority.current);
  const { prior } = authority;
  if (binding(report.binding) !== expected || prior && binding(prior.binding) !== expected) return "stale";
  const payload = canonical(report.result);
  return prior ? replayResult(canonical(prior.result), payload) : "apply";
}
