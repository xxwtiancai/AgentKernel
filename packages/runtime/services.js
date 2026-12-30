/** @import { ServiceRef, ServiceStatus, Services } from "../agentkernel/services.js" */
/** @import { ChildProcess } from "node:child_process" */
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { get as httpGet } from "node:http";
import { isAbsolute } from "node:path";
import worker from "node:process";
import { get, id } from "../core/graph.js";

/** @typedef {{
 *   key: string, instance: string, input: string, owners: Set<string>, released: Set<string>,
 *   ownership: ServiceStatus["ownership"], phase: ServiceStatus["phase"], containment: ServiceStatus["containment"],
 *   risk: ServiceStatus["risk"], exit: ServiceStatus["exit"], port: number | null,
 *   former: Set<string>, child?: ChildProcess, started?: Promise<void>, stopping?: Promise<void>, exited?: Promise<void>
 * }} Entry */

/** @param {unknown} value @returns {value is number} */
function validPort(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65535;
}

/** @param {unknown} value @param {string} type @param {string} instance
 * @returns {value is {port?: unknown, token?: unknown}} */
function matches(value, type, instance) {
  return !!value && typeof value === "object" && "type" in value && value.type === type &&
    "instance" in value && value.instance === instance;
}

/** @param {number} port @param {() => void | Promise<void>} shutdown */
export function serviceReady(port, shutdown) {
  const instance = worker.env.AGENTKERNEL_SERVICE_INSTANCE;
  id(instance, "service instance");
  if (!worker.connected || !validPort(port) || typeof shutdown !== "function") throw new TypeError("Invalid service");
  /** @type {Promise<void> | undefined} */
  let closing;
  const close = () => closing ??= Promise.resolve().then(shutdown);
  const disconnect = () => { if (worker.connected) worker.disconnect(); };
  worker.once("disconnect", () => close().catch(() => {}));
  worker.on("message", message => {
    if (closing || !matches(message, "stop", instance) || typeof message.token !== "string") return;
    const token = message.token;
    close().then(() => {
      if (worker.connected) worker.send({ type: "stopped", instance, token }, disconnect);
    }, disconnect);
  });
  worker.send({ type: "ready", instance, port }, error => { if (error) disconnect(); });
}

/** @param {Entry} entry @returns {ServiceStatus} */
function status(entry) {
  const { key, instance, phase, port, ownership, owners, exit, risk, containment } = entry;
  const cleanup = risk ? "unknown" : phase === "detached" ? "preserved" : phase === "stopped" ? "released" : "active";
  return { key, instance, owners: [...owners], ownership, containment, pid: entry.child?.pid ?? null,
    port, phase, exit: exit && { ...exit }, cleanup, risk };
}

/** @param {Entry} entry @param {number} ms @returns {Promise<"ready" | "closed" | "unknown">} */
async function endpoint({ port, instance }, ms) {
  if (!port) return "unknown";
  return new Promise(resolve => {
    const request = httpGet({ host: "127.0.0.1", port, path: "/.well-known/agentkernel",
      agent: false, signal: AbortSignal.timeout(ms) }, response => {
      resolve(response.statusCode === 200 && response.headers["x-agentkernel-instance"] === instance
        ? "ready" : "unknown");
      response.destroy();
    });
    request.once("error", error => resolve(error.code === "ECONNREFUSED" ? "closed" : "unknown"));
  });
}

/** @param {Promise<void>} event @param {number} ms */
async function bounded(event, ms) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  try {
    await Promise.race([event, new Promise(resolve => { timer = setTimeout(resolve, ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** @param {Entry} entry @param {number} graceMs @param {boolean} failed */
async function shutdown(entry, graceMs, failed) {
  entry.phase = "stopping";
  const { child, exited, instance } = entry;
  if (!child || !exited) {
    entry.phase = "unknown";
    entry.risk = "startup";
    return;
  }
  const token = randomUUID();
  let acknowledged = false;
  if (!entry.exit && child.connected) {
    child.on("message", value => {
      if (matches(value, "stopped", instance) && value.token === token) acknowledged = true;
    });
    child.send({ type: "stop", instance, token }, () => {});
    await bounded(exited, graceMs);
  }
  for (const signal of /** @type {const} */ (["SIGTERM", "SIGKILL"])) {
    if (entry.exit || !child.pid) break;
    child.kill(signal);
    await bounded(exited, graceMs);
  }
  if (!entry.exit) entry.risk = "process";
  else if (failed) entry.risk = "startup";
  else if (!acknowledged || entry.exit.code !== 0) entry.risk = "receipt";
  else if (await endpoint(entry, graceMs) !== "closed") entry.risk = "endpoint";
  entry.phase = entry.risk ? "unknown" : "stopped";
  if (!entry.risk && entry.containment !== "node") entry.risk = "tree";
}

/** @param {Entry} entry @param {number} timeoutMs */
async function check(entry, timeoutMs) {
  const observed = await endpoint(entry, timeoutMs);
  if (entry.stopping || entry.exit || !entry.owners.size) return;
  const connected = entry.ownership === "borrowed" || entry.child?.connected;
  entry.phase = observed === "ready" && connected ? "ready" : "unreachable";
}

/** @param {Entry} entry @param {string} module @param {readonly string[]} args
 * @param {number} timeoutMs @param {number} graceMs */
async function launch(entry, module, args, timeoutMs, graceMs) {
  const { instance } = entry;
  try {
    entry.child = fork(module, args, {
      execArgv: entry.containment === "node" ? ["--permission", "--allow-fs-read=*"] : [],
      env: { AGENTKERNEL_SERVICE_INSTANCE: instance }, stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
  } catch {
    entry.phase = "unknown";
    entry.risk = "startup";
    return;
  }
  const child = entry.child;
  /** @type {Promise<void>} */
  const ready = new Promise(announce => {
    child.on("message", message => {
      if (!entry.port && matches(message, "ready", instance) && validPort(message.port)) {
        entry.port = message.port;
        announce();
      }
    });
    child.on("error", () => { if (!child.pid) announce(); });
    child.on("disconnect", () => {
      if (entry.phase === "ready") entry.phase = "unreachable";
      announce();
    });
    entry.exited = new Promise(done => {
      child.once("close", (code, signal) => {
        entry.exit = { code, signal };
        if (!entry.stopping) {
          entry.phase = "unknown";
          entry.risk = "receipt";
        }
        announce();
        done();
      });
    });
  });
  await bounded(ready, timeoutMs);
  if (entry.port && !entry.stopping) await check(entry, timeoutMs);
  if (entry.phase !== "ready") await (entry.stopping ??= shutdown(entry, graceMs, true));
}

/** @param {{timeoutMs?: number, graceMs?: number, restrictChildren?: boolean}} [options] @returns {Services} */
export function createServices({ timeoutMs = 10000, graceMs = 2000, restrictChildren = false } = {}) {
  if (typeof restrictChildren !== "boolean") throw new TypeError("Invalid child process policy");
  if (restrictChildren && (!worker.allowedNodeEnvironmentFlags.has("--permission") || worker.permission)) {
    throw new RangeError("Cannot enforce a separate child process policy");
  }
  for (const bound of [timeoutMs, graceMs]) {
    if (!Number.isSafeInteger(bound) || bound < 1 || bound > 2147483647) throw new RangeError("Invalid timeout");
  }
  /** @type {Map<string, Entry>} */
  const entries = new Map();
  /** @type {Map<string, Promise<ServiceStatus[]>>} */
  const closed = new Map();

  /** @param {string} owner */
  function active(owner) {
    id(owner, "owner");
    if (closed.has(owner)) throw new Error("Owner already closed");
  }

  /** @param {string} owner @param {ServiceRef} ref @param {boolean} [replay] */
  function owned(owner, { key, instance }, replay = false) {
    const entry = get(entries, key);
    if (entry.instance !== instance || !(entry.owners.has(owner) || replay && entry.released.has(owner))) {
      throw new Error("Service owner or instance mismatch");
    }
    return entry;
  }

  /** @param {string} owner @param {Parameters<Services["start"]>[1] | Parameters<Services["borrow"]>[1]} spec
   * @param {boolean} borrow */
  async function open(owner, spec, borrow) {
    active(owner);
    const { key } = spec;
    id(key, "service key");
    const borrowed = "port" in spec;
    if (borrowed !== borrow) throw new TypeError("Service operation mismatch");
    const args = borrowed ? [] : spec.args ?? [];
    if (borrowed) {
      id(spec.instance, "service instance");
      if (!validPort(spec.port) || "module" in spec) throw new TypeError("Invalid borrowed endpoint");
    } else if (!isAbsolute(spec.module) || spec.module.includes("\0") || !Array.isArray(args) ||
      args.some(value => typeof value !== "string" || value.includes("\0"))) {
      throw new TypeError("Invalid service launch");
    }
    const input = JSON.stringify(borrowed ? [owner, spec.port, spec.instance] : [owner, spec.module, args]);
    const prior = entries.get(key);
    if (prior) {
      if (input !== prior.input || !prior.owners.has(owner)) throw new Error("Conflicting service start");
      await prior.started;
      return status(prior);
    }
    /** @type {Entry} */
    const entry = { key, input, instance: borrowed ? spec.instance : randomUUID(),
      containment: borrowed ? "external" : restrictChildren ? "node" : "unverified",
      ownership: borrowed ? "borrowed" : "temporary", owners: new Set([owner]), released: new Set(), former: new Set(),
      phase: "starting", port: borrowed ? spec.port : null, risk: null, exit: null };
    entries.set(key, entry);
    entry.started = borrowed ? check(entry, timeoutMs) : launch(entry, spec.module, args, timeoutMs, graceMs);
    await entry.started;
    return status(entry);
  }

  /** @param {string} owner @param {ServiceRef} ref @param {string} recipient @param {boolean} retain */
  function grant(owner, ref, recipient, retain) {
    active(recipient);
    const entry = owned(owner, ref);
    if (entry.phase !== "ready" || entry.ownership === "borrowed" || entry.released.has(recipient) ||
        entry.former.has(recipient) || owner === recipient || retain && entry.owners.size !== 1) {
      throw new Error("Invalid service grant");
    }
    if (retain) {
      entry.owners.delete(owner);
      entry.former.add(owner);
    }
    entry.owners.add(recipient);
    entry.ownership = retain ? "retained" : "shared";
    return status(entry);
  }

  /** @type {Services["release"]} */
  async function release(owner, ref) {
    const entry = owned(owner, ref, true);
    if (entry.owners.delete(owner)) {
      entry.released.add(owner);
      if (!entry.owners.size) {
        if (entry.ownership === "borrowed") entry.phase = "detached";
        else entry.stopping ??= shutdown(entry, graceMs, false);
      }
    }
    await entry.stopping;
    return status(entry);
  }

  return {
    start: (owner, spec) => open(owner, spec, false),
    borrow: (owner, spec) => open(owner, spec, true),
    inspect: key => status(get(entries, key)),
    async probe(owner, ref) {
      const entry = owned(owner, ref);
      await entry.started;
      if (!entry.stopping && !entry.exit) await check(entry, timeoutMs);
      return status(entry);
    },
    share: (owner, ref, recipient) => grant(owner, ref, recipient, false),
    retain: (owner, ref, recipient) => grant(owner, ref, recipient, true),
    release,
    async closeOwner(owner) {
      id(owner, "owner");
      const prior = closed.get(owner);
      if (prior) return structuredClone(await prior);
      const closing = Promise.all([...entries.values()]
        .filter(e => e.owners.has(owner) || e.released.has(owner) && e.stopping)
        .map(e => release(owner, e)));
      closed.set(owner, closing);
      return structuredClone(await closing);
    },
  };
}
