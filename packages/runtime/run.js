/** @import { Handle } from "../agentkernel/agents.js" */
/** @import { RunJob, RunOptions, Stage, Workflow } from "../agentkernel/run.js" */
import { id, uniqueIds } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { retry } from "./agents.js";

/** @param {object} value @param {string[]} allowed */
function fields(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(k => !allowed.includes(k))) throw new TypeError("Invalid workflow");
}

/** @param {Stage | RunJob} job @param {boolean} [forwarded] */
function checkJob(job, forwarded = false) {
  const allowed = ["to", "key", "retries"];
  fields(job, forwarded ? allowed : [...allowed, "input", "after"]);
  if (!forwarded && !Object.hasOwn(job, "input")) throw new TypeError("Missing input");
  id(job.to, "agent");
  if (job.key !== undefined) id(job.key, "key");
  if ("after" in job && job.after !== undefined) uniqueIds(job.after);
  if (job.retries !== undefined && (!Number.isSafeInteger(job.retries) || job.retries < 0)) {
    throw new RangeError("Invalid retries");
  }
}

/** @param {Workflow} definition */
export function workflow(definition) {
  canonical(definition);
  const plan = structuredClone(definition);
  if ("series" in plan) {
    fields(plan, ["series"]);
    if (!Array.isArray(plan.series) || !plan.series.length) throw new TypeError("Expected a non-empty series");
    plan.series.forEach((job, i) => checkJob(job, i > 0));
  } else if ("parallel" in plan) {
    fields(plan, ["parallel"]);
    const jobs = plan.parallel;
    if (!jobs || typeof jobs !== "object" || Array.isArray(jobs)) throw new TypeError("Expected named jobs");
    for (const [name, job] of Object.entries(jobs)) {
      id(name, "branch");
      checkJob(job);
    }
  } else if ("map" in plan) {
    fields(plan, ["map", "limit"]);
    if (!Array.isArray(plan.map)) throw new TypeError("Expected jobs");
    if (!Number.isSafeInteger(plan.limit) || plan.limit < 1) throw new RangeError("Invalid map limit");
    for (const job of plan.map) checkJob(job);
  } else checkJob(plan);
  return plan;
}

/** @param {"cancelled"|"timeout"} code */
function interrupted(code) {
  return Object.assign(new Error("Workflow " + code), { code });
}

/** @param {unknown} error @param {string} taskId */
function confirmedFailure(error, taskId) {
  if (!(error instanceof Error) || !("code" in error) || error.code !== "failed" ||
      !("taskId" in error) || error.taskId !== taskId) return false;
  const cause = error.cause;
  if (!(cause instanceof Error) || cause.name === "TimeoutError" || cause.name === "AbortError") return false;
  return !("code" in cause) || cause.code === "failed";
}

/**
 * @param {{delegate(job: RunJob & {[retry]: number}): Promise<Handle<unknown>>}} team
 * @param {Workflow} definition
 * @param {RunOptions} [options]
 */
export async function run(team, definition, { signal, timeoutMs } = {}) {
  const plan = workflow(definition);
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError("Expected an AbortSignal");
  if (signal?.aborted) throw interrupted("cancelled");
  if (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)) {
    throw new RangeError("Invalid timeoutMs");
  }

  const stop = new AbortController();
  /** @type {Set<AbortController>} */
  const observers = new Set();
  /** @param {unknown} reason */
  function interrupt(reason) {
    stop.abort(reason);
    for (const observer of observers) observer.abort();
  }
  const cancel = () => interrupt(interrupted("cancelled"));
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => interrupt(interrupted("timeout")), timeoutMs);

  /** @param {RunJob} job */
  async function execute({ retries = 0, ...job }) {
    for (let attempt = 0; ; attempt++) {
      stop.signal.throwIfAborted();
      const handle = await team.delegate({ ...job, [retry]: attempt });
      const observer = new AbortController();
      observers.add(observer);
      try {
        stop.signal.throwIfAborted();
        const value = await handle.result({ signal: observer.signal });
        return { id: handle.id, value };
      } catch (error) {
        if (stop.signal.aborted) {
          await handle.cancel();
          throw stop.signal.reason;
        }
        if (attempt >= retries || !confirmedFailure(error, handle.id)) throw error;
      } finally {
        observers.delete(observer);
      }
    }
  }

  try {
    if ("series" in plan) {
      const [first, ...rest] = plan.series;
      let result = await execute(first);
      for (const stage of rest) {
        result = await execute({ ...stage, input: result.value, after: [result.id] });
      }
      return result.value;
    }
    if ("parallel" in plan) {
      const branches = Object.entries(plan.parallel).map(async ([name, job]) =>
        [name, (await execute(job)).value]);
      return Object.fromEntries(await Promise.all(branches));
    }
    if ("map" in plan) {
      const { map, limit } = plan;
      const values = new Array(map.length);
      let next = 0;
      async function submit() {
        while (next < map.length) {
          const index = next++;
          values[index] = (await execute(map[index])).value;
        }
      }
      await Promise.all(Array.from({ length: Math.min(limit, map.length) }, submit));
      return values;
    }
    return (await execute(plan)).value;
  } catch (error) {
    interrupt(error);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
