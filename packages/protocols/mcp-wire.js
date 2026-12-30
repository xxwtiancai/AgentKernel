/** @import { McpStdio, McpToolResult, McpResourceResult } from "../agentkernel/mcp.js" */
import { canonical } from "../core/wire.js";
import { id } from "../core/graph.js";

/** @param {string | number} code @param {string} [detail] */
export function fault(code, detail = String(code)) {
  return Object.assign(new Error(detail), { code });
}

/** @param {unknown} value @returns {asserts value is Record<string, unknown>} */
export function object(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw fault("protocol");
}

/** @param {unknown} error */
export function rpcError(error) {
  object(error);
  if (typeof error.code !== "number" || !Number.isSafeInteger(error.code) ||
      typeof error.message !== "string") throw fault("protocol");
  return fault(error.code, error.message);
}

/** @param {Record<string, unknown>} value */
export function complete(value) {
  if (value.resultType !== undefined && value.resultType !== "complete") throw fault("protocol");
}

/** @param {Record<string, unknown>} value @returns {McpToolResult} */
export function toolResult(value) {
  complete(value);
  if (!Array.isArray(value.content) || (value.isError !== undefined && typeof value.isError !== "boolean")) {
    throw fault("protocol");
  }
  if (value.structuredContent !== undefined) object(value.structuredContent);
  for (const block of value.content) {
    object(block);
    id(block.type);
    if (block.type === "text" && typeof block.text !== "string") throw fault("protocol");
  }
  return /** @type {McpToolResult} */ (/** @type {unknown} */ (value));
}

/** @param {Record<string, unknown>} value @returns {McpResourceResult} */
export function resourceResult(value) {
  complete(value);
  if (!Array.isArray(value.contents)) throw fault("protocol");
  for (const entry of value.contents) {
    object(entry);
    id(entry.uri);
    if ((typeof entry.text === "string") === (typeof entry.blob === "string") ||
        (entry.mimeType !== undefined && typeof entry.mimeType !== "string")) throw fault("protocol");
  }
  return /** @type {McpResourceResult} */ (/** @type {unknown} */ (value));
}

/** @param {McpStdio} channel @param {number} timeoutMs @param {() => void} invalidate */
export function stdio(channel, timeoutMs, invalidate) {
  /** @type {Map<string, { resolve: (value: Record<string, unknown>) => void,
   * reject: (reason: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
  const pending = new Map();
  let closed = false;
  /** @param {Error} [error] */
  function close(error = fault("disconnected")) {
    closed = true;
    invalidate();
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    pending.clear();
  }

  /** @param {string} line */
  function receive(line) {
    const message = JSON.parse(line);
    object(message);
    if (message.jsonrpc !== "2.0") throw fault("protocol");
    if (typeof message.method === "string" && message.method.startsWith("notifications/") &&
        !Object.hasOwn(message, "id")) return;
    if (typeof message.id !== "string" || !pending.has(message.id) || "method" in message ||
        Object.hasOwn(message, "result") === Object.hasOwn(message, "error")) throw fault("protocol");
    const item = pending.get(message.id);
    if (!item) throw fault("protocol");
    if ("error" in message) item.reject(rpcError(message.error));
    else {
      object(message.result);
      item.resolve(message.result);
    }
    clearTimeout(item.timer);
    pending.delete(message.id);
  }

  async function read() {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let part = "";
    try {
      for await (const chunk of channel.stdout) {
        if (closed) return;
        part += decoder.decode(chunk, { stream: true });
        for (let newline; (newline = part.indexOf("\n")) !== -1;) {
          if (newline > 4_194_304) throw fault("protocol");
          receive(part.slice(0, newline));
          part = part.slice(newline + 1);
        }
        if (part.length > 4_194_304) throw fault("protocol");
      }
      close();
    } catch {
      close(fault("protocol"));
    }
  }
  channel.stdin.on("error", () => close());
  void read();

  /** @param {string} method @param {object} params @param {string} [key] */
  function send(method, params, key) {
    if (closed) throw fault("disconnected");
    const data = canonical({ jsonrpc: "2.0", method, params, ...(key && { id: key }) });
    channel.stdin.write(data + "\n", error => { if (error) close(); });
  }

  /** @param {string} key @param {string} method @param {object} params
   * @returns {Promise<Record<string, unknown>>} */
  function request(key, method, params) {
    if (closed) throw fault("disconnected");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(fault("disconnected")), timeoutMs);
      pending.set(key, { resolve, reject, timer });
      try { send(method, params, key); } catch { close(); }
    });
  }
  return { request, notify: send, close };
}
