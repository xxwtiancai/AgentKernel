/** @import { ProcessOptions, ProcessSession, ProcessBinding, ProcessReply, ProcessReceipt } from "../agentkernel/process.js" */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { platform } from "node:process";
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";

/** @typedef {Parameters<ProcessSession["run"]>[1]} Invocation */
/** @typedef {{binding: ProcessBinding, transport: "pipe" | "terminal", pid: number | null,
 * status: ProcessReceipt["status"], exit: ProcessReceipt["exit"], reason?: string}} Receipt */

/** @param {string} reason @param {string} [code] */
function refusal(reason, code = "uncertain") {
  return Object.assign(new Error("Process " + reason), { code });
}

/** @param {string} text */
function literal(text) {
  if (typeof text !== "string" || text.includes("\0")) throw new TypeError("Invalid process argument");
  return text;
}

/** @param {ProcessOptions} options */
function launchOptions({ command, args = [], cwd, transport = "pipe", env = {} }) {
  if (!isAbsolute(literal(command)) || !isAbsolute(literal(cwd)) || !Array.isArray(args)) {
    throw new TypeError("Expected absolute command, argv and working directory");
  }
  const argv = Array.from(args, literal);
  /** @type {Record<string,string>} */
  const environment = Object.create(null);
  for (const [key, value] of Object.entries(env)) {
    if (!["LANG", "LC_ALL", "TZ", "TERM"].includes(key)) throw new TypeError("Unsupported process environment");
    environment[key] = literal(value);
  }
  if (transport === "pipe") return { command, args: argv, cwd, env: environment };
  if (transport !== "terminal" || platform !== "linux") throw new TypeError("Unsupported terminal");
  const values = [...Object.entries(environment).map(([key, value]) => key + "=" + value), command, ...argv];
  const variables = values.map((_, i) => "AK_ARG_" + i);
  const script = 'exec /usr/bin/env -i ' + variables.map(key => '"$' + key + '"').join(" ");
  return {
    command: "/usr/bin/script", args: ["--quiet", "--return", "--echo", "never", "--command", script, "/dev/null"],
    cwd, env: { SHELL: "/bin/sh", ...Object.fromEntries(variables.map((key, i) => [key, values[i]])) },
  };
}

/** @param {string} text @param {string} expected @returns {ProcessReply} */
function reply(text, expected) {
  const event = JSON.parse(text);
  if (!event || Object.keys(event).length !== 3 || !Object.hasOwn(event, "value") ||
      !["progress", "result", "failed"].includes(event.kind) || canonical(event.binding) !== expected) {
    throw refusal("unbound response");
  }
  canonical(event.value);
  return event;
}

/** @param {ProcessOptions} options @returns {ProcessSession} */
export function createProcessSession(options) {
  const { id: sessionId, transport = "pipe", timeoutMs = 60000, maxOutputBytes = 65536, graceMs = 1000 } = options;
  id(sessionId, "session");
  for (const value of [timeoutMs, maxOutputBytes, graceMs]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 2147483647) throw new RangeError("Invalid process limit");
  }
  const launch = launchOptions(options);
  const { interactive } = options;
  if (interactive !== undefined && (transport !== "terminal" ||
      typeof interactive?.authorize !== "function" || typeof interactive.attach !== "function")) {
    throw new TypeError("Interactive input requires an authorized terminal");
  }
  /** @type {Map<string, { request: string, receipt: Receipt, completion: Promise<unknown> }>} */
  const grants = new Map();
  const attempts = new Set();
  /** @type {Set<() => void>} */
  const stops = new Set();
  let closed = false;

  /** @param {Invocation} context @param {Receipt} receipt @param {string} packet @param {number} [launchBeforeMs] */
  function execute(context, receipt, packet, launchBeforeMs) {
    const { signal } = context;
    const expected = canonical(receipt.binding);
    if (signal.aborted || closed) {
      receipt.status = "stopped";
      throw refusal("cancelled before start", "failed");
    }
    return new Promise((resolve, reject) => {
      /** @type {ReturnType<typeof spawn>} */
      let child;
      if (interactive) {
        let allowed = false;
        try { allowed = interactive.authorize() === true; } catch { /* fail closed before launch */ }
        if (!allowed || signal.aborted || closed) {
          receipt.status = "failed";
          receipt.reason = "denied";
          reject(refusal("terminal launch denied", "failed"));
          return;
        }
      }
      if (launchBeforeMs !== undefined && performance.now() >= launchBeforeMs) {
        receipt.status = "failed";
        receipt.reason = "launch_deadline";
        reject(refusal("launch deadline expired", "failed"));
        return;
      }
      try {
        child = spawn(launch.command, launch.args, {
          cwd: launch.cwd, env: launch.env, shell: false, stdio: ["pipe", "pipe", "pipe"],
        });
      } catch {
        receipt.status = "failed";
        reject(refusal("not started", "failed"));
        return;
      }
      receipt.pid = child.pid ?? null;
      const decoder = new TextDecoder("utf-8", { fatal: true });
      /** @type {ProcessReply | undefined} */
      let result;
      let buffer = "", used = 0;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let escalation;
      const timeout = setTimeout(() => stop("timeout"), timeoutMs);

      /** @param {string} reason */
      function stop(reason) {
        if (receipt.reason) return;
        receipt.reason = reason;
        if (!child.pid) return;
        child.stdin.destroy();
        child.kill("SIGTERM");
        escalation = setTimeout(() => {
          child.kill("SIGKILL");
          child.stdout.destroy();
          child.stderr.destroy();
        }, graceMs);
      }
      const abort = () => stop("cancel");
      const shutdown = () => stop("close");
      stops.add(shutdown);
      signal.addEventListener("abort", abort, { once: true });
      child.on("error", () => stop("process_error"));
      child.stdin.on("error", () => stop("stdin"));
      child.stdout.on("error", () => stop("stdout"));
      child.stderr.on("error", () => stop("stderr"));

      /** @param {Uint8Array} chunk */
      function count(chunk) {
        used += chunk.byteLength;
        if (used > maxOutputBytes) stop("output_limit");
      }
      child.stderr.on("data", count);
      child.stdout.on("data", bytes => {
        count(bytes);
        if (receipt.reason) return;
        try {
          buffer += decoder.decode(bytes, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (result || receipt.reason) throw refusal("unexpected output");
            const event = reply(line, expected);
            if (event.kind === "progress") context.progress(event.value);
            else result = event;
          }
        } catch {
          stop("invalid_reply");
        }
      });
      child.once("close", (code, term) => {
        clearTimeout(timeout);
        clearTimeout(escalation);
        signal.removeEventListener("abort", abort);
        stops.delete(shutdown);
        receipt.exit = { code, signal: term };
        try { buffer += decoder.decode(); } catch { receipt.reason ??= "invalid_utf8"; }
        if (receipt.reason === "cancel" && transport === "pipe" && (code !== null || term !== null)) {
          receipt.status = "stopped";
          reject(refusal("stopped", "failed"));
        } else if (!child.pid) {
          receipt.status = "failed";
          reject(refusal("not started", "failed"));
        } else if (!receipt.reason && !buffer && !term && code === 0 && result?.kind === "result") {
          receipt.status = "succeeded";
          resolve(result.value);
        } else if (!receipt.reason && !buffer && !term && code === 1 && result?.kind === "failed") {
          receipt.status = "failed";
          reject(refusal("reported failure", "failed"));
        } else {
          receipt.reason ??= "unconfirmed";
          receipt.status = "unknown";
          reject(refusal(receipt.reason));
        }
      });
      if (signal.aborted) abort();
      else if (!interactive) child.stdin.end(packet);
      else if (child.pid) {
        try {
          child.stdin.write(packet);
          interactive.attach(structuredClone(receipt.binding), (input, reserve) => {
            if (closed || signal.aborted || receipt.reason || result || receipt.exit) {
              throw refusal("terminal closed", "closed");
            }
            const frame = canonical({ binding: receipt.binding, input }) + "\n";
            if (new TextEncoder().encode(frame).byteLength > 4095) throw refusal("input limit", "failed");
            if (interactive.authorize() !== true) throw refusal("terminal input denied", "denied");
            if (closed || signal.aborted || receipt.reason || result || receipt.exit) {
              throw refusal("terminal closed", "closed");
            }
            if (reserve && reserve() !== true) return;
            child.stdin.write(frame);
          });
        } catch {
          stop("stdin");
        }
      }
    });
  }

  return {
    id: sessionId,
    capabilities: Object.freeze({ transport, protocol: "agentkernel-json/1", cancel: transport === "pipe" ? "direct" : "request",
      tools: false, resume: false, result: "bound-reply-and-exit" }),
    inspect(grant) {
      const record = grants.get(grant);
      return record && structuredClone(record.receipt);
    },
    async run(input, context, launchBeforeMs) {
      if (launchBeforeMs !== undefined && !Number.isFinite(launchBeforeMs)) {
        throw new RangeError("Invalid process launch deadline");
      }
      const { grant, scope, taskId, rootTaskId, attemptId } = context;
      for (const value of [grant, scope, taskId, rootTaskId, attemptId]) id(value);
      if (context.sessionId !== sessionId) throw refusal("wrong session", "conflict");
      const identity = { sessionId, grant, scope, taskId, rootTaskId, attemptId };
      const request = canonical({ identity, input });
      const prior = grants.get(grant);
      if (prior) {
        if (prior.request !== request) throw refusal("reused grant", "conflict");
        return structuredClone(await prior.completion);
      }
      if (closed) throw refusal("closed", "closed");
      const attempt = canonical([scope, attemptId]);
      if (attempts.has(attempt)) throw refusal("reused attempt", "conflict");
      const binding = { ...identity, requestId: randomUUID() };
      const packet = canonical({ binding, input }) + "\n";
      const oversized = new TextEncoder().encode(packet).byteLength > (transport === "terminal" ? 4095 : 1048576);
      if (oversized && !interactive) {
        throw refusal("input limit", "failed");
      }
      /** @type {Receipt} */
      const receipt = { binding, transport, status: "running", pid: null, exit: null };
      const completion = Promise.resolve().then(() => {
        if (oversized) {
          receipt.status = "failed";
          receipt.reason = "input_limit";
          throw refusal("input limit", "failed");
        }
        return execute(context, receipt, packet, launchBeforeMs);
      });
      attempts.add(attempt);
      grants.set(grant, { request, receipt, completion });
      return structuredClone(await completion);
    },
    async close() {
      closed = true;
      for (const stop of stops) stop();
      await Promise.allSettled([...grants.values()].map(record => record.completion));
    },
  };
}
