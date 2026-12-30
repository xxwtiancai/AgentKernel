/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { A2AOptions, A2AAction, A2AClient, A2AResult, A2ATask, A2ASend } from "../agentkernel/a2a.js" */
import { createHash } from "node:crypto";
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "../store/migration.js";
import { transaction } from "../store/transaction.js";

const mime = "application/a2a+json";
const version = "1.0";
const terminal = new Set(["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_REJECTED", "TASK_STATE_CANCELED"]);
const states = new Set([...terminal, "TASK_STATE_SUBMITTED", "TASK_STATE_WORKING",
  "TASK_STATE_INPUT_REQUIRED", "TASK_STATE_AUTH_REQUIRED"]);

/** @param {string} code @returns {never} */
function refuse(code) {
  throw Object.assign(new Error("A2A " + code), { code });
}

/** @param {any} parts */
function validateParts(parts) {
  if (!Array.isArray(parts) || !parts.length) refuse("invalid");
  for (const part of parts) {
    const tags = ["text", "data", "raw", "url"].filter(k => Object.hasOwn(part, k));
    if (tags.length !== 1 || (tags[0] !== "data" && typeof part[tags[0]] !== "string")) refuse("invalid");
  }
}

/** @param {any} task @param {string} [context] @param {string} [expected] @returns {A2ATask} */
function validateTask(task, context, expected) {
  id(task.id);
  id(task.contextId);
  if ((context && task.contextId !== context) || (expected && task.id !== expected) ||
      !states.has(task.status?.state) || [".", ".."].includes(task.id)) refuse("invalid");
  if (task.artifacts !== undefined && !Array.isArray(task.artifacts)) refuse("invalid");
  const ids = new Set();
  for (const artifact of task.artifacts ?? []) {
    id(artifact.artifactId);
    if (ids.has(artifact.artifactId)) refuse("invalid");
    ids.add(artifact.artifactId);
    validateParts(artifact.parts);
  }
  return task;
}

/** @param {Response} response @param {boolean} stream */
async function* frames(response, stream) {
  const type = response.headers.get("content-type")?.split(";")[0].trim();
  const negotiated = response.headers.get("a2a-version");
  if ((negotiated && negotiated !== version) || response.status !== 200 || !response.body || (stream ? type !== "text/event-stream"
    : type !== mime && type !== "application/json")) {
    await response.body?.cancel();
    refuse("unavailable");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 4 * 1024 * 1024) refuse("oversize");
      buffer += decoder.decode(value, { stream: true });
      if (!stream) continue;
      const events = buffer.split(/\r?\n\r?\n/u);
      buffer = events.pop() ?? "";
      for (const event of events) {
        const lines = event.split(/\r?\n/u).filter(line => line.startsWith("data:"));
        if (lines.length) yield JSON.parse(lines.map(line => line.slice(5)).join("\n"));
      }
    }
    buffer += decoder.decode();
    if (!stream) yield JSON.parse(buffer);
    else if (buffer.trim()) refuse("truncated");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** @param {Response} response */
async function single(response) {
  for await (const value of frames(response, false)) return value;
  refuse("invalid");
}

/** @param {A2AResult} result */
function handle(result) {
  if (result.kind === "task") return { taskId: result.task.id, contextId: result.task.contextId };
  if (result.kind === "unknown" && result.taskId && result.contextId) {
    return { taskId: result.taskId, contextId: result.contextId };
  }
}

/** @param {Connection} db @param {A2AOptions} options @returns {A2AClient} */
export function openA2A(db, options) {
  const { scope, principal, instance, generation, access, timeoutMs = 30000 } = options;
  for (const name of [scope, principal, instance]) id(name);
  const url = new URL(options.endpoint);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname)))) refuse("endpoint");
  if (!Number.isSafeInteger(generation) || generation < 1 || !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 || timeoutMs > 2147483647) refuse("invalid");
  const endpoint = url.href.replace(/\/$/, "");
  const target = { scope, principal, endpoint, instance, generation };
  const binding = canonical(target);
  const card = new URL("/.well-known/agent-card.json", url).href;
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_a2a (
    id TEXT PRIMARY KEY, binding TEXT NOT NULL, payload TEXT NOT NULL, root TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0, task TEXT, result TEXT NOT NULL, UNIQUE(binding,task)
  ) STRICT`);
  const find = db.prepare("SELECT * FROM agentkernel_a2a WHERE id=?");
  const insert = db.prepare("INSERT INTO agentkernel_a2a(id,binding,payload,root,result) VALUES (?,?,?,?,?)");
  const save = db.prepare("UPDATE agentkernel_a2a SET revision=revision+1,result=?,task=NULLIF(?, '') WHERE id=? AND revision=?");

  /** @param {string} operation */
  function key(operation) {
    id(operation);
    return canonical([scope, principal, operation]);
  }

  /** @param {A2AAction} action @param {string} [operation] @param {string} [taskId] */
  function permit(action, operation, taskId) {
    const identity = access({ ...target, action, operation, taskId });
    if (identity?.authorized !== true) refuse("denied");
    return identity.authorization;
  }

  /** @param {A2AAction} action @param {string} path @param {string} [operation] @param {string} [taskId]
   * @param {unknown} [body] @param {AbortSignal} [signal] @param {boolean} [stream] */
  function request(action, path, operation, taskId, body, signal, stream = false) {
    if (db.isTransaction) refuse("uncommitted");
    const authorization = permit(action, operation, taskId);
    const accept = action === "discover" ? "application/json" : stream ? "text/event-stream" : mime;
    const headers = new Headers({ "A2A-Version": version, Accept: accept });
    if (authorization) headers.set("Authorization", authorization);
    if (body) headers.set("Content-Type", mime);
    const timeout = AbortSignal.timeout(timeoutMs);
    return fetch(path, {
      method: body ? "POST" : "GET", headers, body: body ? canonical(body) : undefined,
      redirect: "error", signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
  }

  /** @type {A2AClient["discover"]} */
  async function discover() {
    const data = await single(await request("discover", card));
    if (!Array.isArray(data?.supportedInterfaces) || !data.supportedInterfaces.some(
      (/** @type {any} */ item) => item.protocolVersion === version && item.protocolBinding === "HTTP+JSON" &&
        !item.tenant && item.url.replace(/\/$/, "") === endpoint) ||
      !data.capabilities || data.capabilities.extensions?.some((/** @type {any} */ item) => item.required !== false &&
        item.required !== undefined)) refuse("unsupported");
    return { version, binding: "HTTP+JSON", streaming: data.capabilities.streaming === true };
  }

  /** @param {string} operation */
  function load(operation) {
    const row = find.get(key(operation));
    if (!row) refuse("missing");
    if (row.binding !== binding || typeof row.root !== "string") refuse("stale");
    const root = find.get(row.root);
    if (!root || root.binding !== binding || typeof root.result !== "string" || typeof root.revision !== "number") {
      refuse("stale");
    }
    /** @type {A2AResult} */
    const result = JSON.parse(root.result);
    return { root: row.root, revision: root.revision, result };
  }

  /** @param {ReturnType<typeof load>} current @param {A2AResult} value */
  function replace(current, value) {
    const task = handle(value)?.taskId ?? "";
    const count = save.run(canonical(value), task && canonical(task), current.root, current.revision);
    if (Number(count.changes) !== 1) refuse("stale");
    current.revision++;
    current.result = value;
    return value;
  }

  /** @param {string} operation @returns {A2AResult} */
  function read(operation) {
    permit("read", operation);
    const { result } = load(operation);
    if (handle(result)) permit("read", operation, handle(result)?.taskId);
    return result;
  }

  /** @param {string} op @param {boolean} cancel @param {AbortSignal} [signal] @returns {Promise<A2AResult>} */
  async function query(op, cancel, signal) {
    const current = load(op);
    const ref = handle(current.result);
    const action = cancel ? "cancel" : "read";
    permit(action, op, ref?.taskId);
    if (!ref || (current.result.kind === "task" && terminal.has(current.result.task.status.state))) return current.result;
    await discover();
    const path = endpoint + "/tasks/" + encodeURIComponent(ref.taskId) + (cancel ? ":cancel" : "");
    /** @type {A2AResult} */
    let result;
    try {
      const response = await request(action, path, op, ref.taskId, cancel ? {} : undefined, signal);
      result = { kind: "task", task: validateTask(await single(response), ref.contextId, ref.taskId) };
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "denied") throw error;
      result = { kind: "unknown", operation: op, ...ref };
    }
    return transaction(db, () => {
      permit(action, op, ref.taskId);
      return replace(current, result);
    });
  }

  /** @param {A2ASend} input */
  function prepare(input) {
    const { kind, id: messageId, text } = input;
    id(messageId);
    id(text);
    /** @type {Array<{text: string} | {data: {artifactId: string}}>} */
    const parts = [{ text }];
    const message = { messageId, role: "ROLE_USER", parts };
    if (kind === "send") {
      if (input.contextId !== undefined) id(input.contextId);
      return { message: { ...message, ...(input.contextId && { contextId: input.contextId }) }, root: key(messageId) };
    }
    const previous = load(input.operation);
    const { result } = previous;
    if (result.kind !== "task") refuse("invalid");
    const { id: taskId, contextId, artifacts, status } = result.task;
    permit("read", input.operation, taskId);
    if (kind === "rework") {
      if (!terminal.has(status.state) || !artifacts?.some(a => a.artifactId === input.artifactId)) refuse("invalid");
      parts.push({ data: { artifactId: input.artifactId } });
      return { message: { ...message, contextId, referenceTaskIds: [taskId] }, root: key(messageId) };
    }
    const required = kind === "input" ? "TASK_STATE_INPUT_REQUIRED" : "TASK_STATE_AUTH_REQUIRED";
    if ((kind !== "input" && kind !== "authorization") || status.state !== required) refuse("invalid");
    return { message: { ...message, contextId, taskId }, root: previous.root, previous };
  }

  return {
    discover, read,
    refresh: (op, signal) => query(op, false, signal),
    cancel: (op, signal) => query(op, true, signal),
    async send(requestInput, { stream = false, signal, onEvent } = {}) {
      const encoded = canonical(requestInput);
      const payload = createHash("sha256").update(encoded).digest("hex");
      /** @type {A2ASend} */
      const input = JSON.parse(encoded);
      if (!["send", "input", "authorization", "rework"].includes(input.kind)) refuse("invalid");
      const op = input.id;
      const requestId = key(op);
      const prior = find.get(requestId);
      if (prior) {
        if (prior.binding !== binding) refuse("stale");
        if (prior.payload !== payload) refuse("conflict");
        return read(op);
      }
      const capabilities = await discover();
      if (stream && !capabilities.streaming) refuse("unsupported");
      const prepared = transaction(db, () => {
        const stored = find.get(requestId);
        if (stored) {
          if (stored.binding !== binding) refuse("stale");
          if (stored.payload !== payload) refuse("conflict");
          return;
        }
        const { message, root, previous } = prepare(input);
        const ref = previous && handle(previous.result);
        permit(input.kind, op, ref?.taskId);
        const pending = { kind: /** @type {const} */ ("unknown"), operation: op, ...ref };
        insert.run(requestId, binding, payload, root, canonical(pending));
        if (previous) replace(previous, pending);
        return { message, current: load(op), ref };
      });
      if (!prepared) return read(op);
      const { current, ref, message } = prepared;
      const path = endpoint + (stream ? "/message:stream" : "/message:send");
      const body = { message, configuration: { returnImmediately: true } };
      /** @type {A2AResult | undefined} */
      let result;
      let first = true;
      try {
        const response = await request(input.kind, path, op, ref?.taskId, body, signal, stream);
        for await (const event of frames(response, stream)) {
          const kinds = ["message", "task", "statusUpdate", "artifactUpdate"].filter(k => Object.hasOwn(event, k));
          if (kinds.length !== 1) refuse("invalid");
          if (first) {
            first = false;
            if (event.message) {
              const reply = event.message;
              id(reply.messageId);
              id(reply.contextId);
              validateParts(reply.parts);
              if (reply.role !== "ROLE_AGENT" || input.kind !== "send" || reply.taskId ||
                  (message.contextId && message.contextId !== reply.contextId)) refuse("invalid");
              result = { kind: "message", message: reply };
            } else {
              const task = validateTask(event.task, message.contextId, ref?.taskId);
              const link = { kind: /** @type {const} */ ("unknown"), operation: op, taskId: task.id, contextId: task.contextId };
              transaction(db, () => replace(current, link));
              result = { kind: "task", task };
            }
          } else {
            if (result?.kind !== "task" || terminal.has(result.task.status.state)) refuse("invalid");
            const update = event.statusUpdate ?? event.artifactUpdate;
            if (!update || result.task.id !== update.taskId || result.task.contextId !== update.contextId) refuse("invalid");
            if (event.statusUpdate) {
              const task = validateTask({ ...result.task, status: update.status });
              result = { kind: "task", task };
            } else {
              id(update.artifact.artifactId);
              validateParts(update.artifact.parts);
            }
          }
          permit(input.kind, op, handle(result)?.taskId);
          onEvent?.(structuredClone(event));
        }
        if (!result) refuse("invalid");
        if (stream && result.kind === "task") {
          const state = result.task.status.state;
          if (state === "TASK_STATE_SUBMITTED" || state === "TASK_STATE_WORKING") refuse("truncated");
          return await query(op, false, signal);
        }
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "denied") throw error;
        return read(op);
      }
      return transaction(db, () => {
        permit(input.kind, op, handle(result)?.taskId);
        return replace(current, result);
      });
    },
  };
}
