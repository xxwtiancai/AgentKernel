/** @import { FlowAddress, FlowReport, FlowStore } from "../agentkernel/flows.js" */
/** @import { ProcessReceipt } from "../agentkernel/process.js" */
/** @import { FlowPreflightOptions, FlowPreflightResult } from "../agentkernel/flow-runner.js" */
import { canonical } from "../core/wire.js";

const expired = Symbol();

/** @param {Promise<unknown>} running @param {number} ms */
async function wait(running, ms) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => resolve(expired), ms);
  });
  try {
    return await Promise.race([running, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** @param {FlowStore} flows @param {FlowAddress} step @param {FlowPreflightOptions} options
 * @returns {Promise<FlowPreflightResult>} */
export async function runFlowPreflight(flows, step, options) {
  const { current, command, outerTimeoutMs, stopWaitMs = 2000, protect } = options;
  for (const ms of [outerTimeoutMs, stopWaitMs]) {
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2147483647) throw new RangeError("Invalid preflight deadline");
  }
  if (command.capabilities.transport !== "pipe" || command.capabilities.cancel !== "direct") {
    throw new TypeError("Preflight requires an observable direct process");
  }
  if (flows.watermark().generation > 0 && typeof protect !== "function") {
    throw new TypeError("Missing workflow watermark protection");
  }
  function barrier() {
    if (protect && protect(flows.watermark()) !== true) throw new Error("Workflow position unconfirmed");
  }
  function actor() {
    const identity = current();
    if (identity.human === true || identity.principal !== command.id) throw new Error("Wrong preflight actor");
    return identity;
  }

  const end = performance.now() + outerTimeoutMs;
  const claimed = flows.claim(step, actor());
  if (!claimed) return { status: "unavailable" };
  const ticket = claimed;
  barrier();
  const { key, step: address } = ticket;
  const run = flows.read(address.run);
  if (run.status !== "active" || flows.lookup(address, actor())?.key !== key) {
    throw new Error("Preflight claim withdrawn");
  }

  /** @param {"passed" | "skipped_precheck" | "dispatch_failed"} status
   * @param {ProcessReceipt | null} receipt @returns {FlowPreflightResult} */
  function settle(status, receipt) {
    /** @type {FlowReport} */
    const report = status === "passed"
      ? { ending: { outcome: "passed" }, output: { passed: true } }
      : { ending: { engineResult: status === "skipped_precheck" ? "skipped" : "error" }, output: { status, receipt } };
    flows.complete(ticket, report, actor());
    barrier();
    return { status, ticket, receipt };
  }

  const controller = new AbortController();
  const identity = { sessionId: command.id, scope: address.scope, rootTaskId: address.run,
    taskId: canonical(address), attemptId: canonical(["preflight", key]), grant: key };
  if (performance.now() >= end) return settle("dispatch_failed", null);
  const running = command.run(run.input, {
    ...identity, notes: [], signal: controller.signal, progress() {},
  }, end).catch(() => undefined);
  const result = await wait(running, Math.max(1, end - performance.now()));
  const late = result === expired || performance.now() >= end;
  if (result === expired) {
    controller.abort();
    await wait(running, stopWaitMs);
  }
  const receipt = command.inspect(key) ?? null;
  if (!receipt || receipt.transport !== "pipe" ||
      Object.entries(identity).some(([name, value]) => Reflect.get(receipt.binding, name) !== value)) {
    return { status: "unknown", ticket, receipt: null };
  }
  const { exit, reason, status } = receipt;
  if (status === "failed" && receipt.pid === null) return settle("dispatch_failed", receipt);
  if (exit && receipt.pid && (exit.code !== null || exit.signal !== null)) {
    if (reason === "timeout") return settle("skipped_precheck", receipt);
    if (late) return settle("dispatch_failed", receipt);
    if (status === "failed" || (reason === "unconfirmed" && exit.code !== null && exit.code > 0)) {
      return settle("skipped_precheck", receipt);
    }
    if (status === "succeeded" && typeof result === "boolean") {
      return settle(result ? "passed" : "skipped_precheck", receipt);
    }
  }
  return { status: "unknown", ticket, receipt };
}
