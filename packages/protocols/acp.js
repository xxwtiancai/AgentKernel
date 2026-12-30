/** @import { AcpClient, AcpMessage, AcpOptions, AcpPermission, AcpSession, AcpTransport } from "../agentkernel/acp.js" */
import { id, uniqueIds } from "../core/graph.js";

/** @typedef {{ id: string; phase: "inactive" | "load" | "resume" | "live" | "closing"; prompting: boolean }} Root */
/** @typedef {{ root: Root; parent: string | null; announced: boolean; cancel: boolean; state: AcpSession["state"] }} Session */
/** @typedef {{ subject: string; signal: AbortController; ids: Set<string> }} Permission */
/** @typedef {{ resolve: (message: AcpMessage) => void; reject: (error: Error) => void }} Pending */

/** @param {string | number} code */
function failure(code) {
  return Object.assign(new Error("ACP " + code), { code });
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is string | number} */
function requestId(value) {
  return typeof value === "string" || Number.isSafeInteger(value);
}

/** @param {string} cwd */
function directory(cwd) {
  id(cwd);
  if (!/^(?:\/|[a-zA-Z]:[\\/])/.test(cwd) || cwd.includes("\0")) throw new TypeError("Expected an absolute working directory");
  return { cwd, mcpServers: [] };
}

/** @param {AcpTransport} transport @param {AcpOptions} [options] @returns {Promise<AcpClient>} */
export async function connectAcp(transport, options = {}) {
  const { roots = [], subagents = true, onUpdate, onPermission } = options;
  uniqueIds(roots);
  if (typeof subagents !== "boolean") throw new TypeError("Expected a subagent policy");
  /** @type {Map<string, Session>} */
  const registry = new Map();
  /** @type {Map<number, Pending>} */
  const pending = new Map();
  /** @type {Map<number | string, Permission>} */
  const permissions = new Map();
  let sequence = 0;
  let connected = true;
  /** @type {(reason?: Error) => void} */
  let disconnected = () => {};
  /** @type {Promise<Error | undefined>} */
  const closed = new Promise(resolve => { disconnected = resolve; });

  /** @param {string} sessionId @param {Root["phase"]} phase */
  function register(sessionId, phase) {
    id(sessionId, "root session");
    if (registry.has(sessionId)) throw failure("protocol");
    registry.set(sessionId, { root: { id: sessionId, phase, prompting: false },
      parent: null, announced: true, cancel: true, state: null });
  }
  for (const root of roots) register(root, "inactive");

  /** @param {string} sessionId @param {boolean} [allowInactive] */
  function parent(sessionId, allowInactive = false) {
    const session = registry.get(sessionId);
    if (!connected || !session || session.parent !== null ||
        session.root.phase !== "live" && !(allowInactive && session.root.phase === "inactive")) {
      throw failure("restricted");
    }
    return session.root;
  }

  /** @param {string} sessionId */
  function current(sessionId) {
    const session = registry.get(sessionId);
    if (!session?.announced || session.root.phase === "inactive") throw failure("protocol");
    return session;
  }

  /** @param {Error} [error] */
  function disconnect(error) {
    if (!connected) return;
    connected = false;
    for (const { root } of registry.values()) root.phase = "inactive";
    for (const request of pending.values()) request.reject(error ?? failure("disconnected"));
    pending.clear();
    for (const row of permissions.values()) row.signal.abort();
    permissions.clear();
    disconnected(error);
    transport.stdin.end();
  }

  /** @param {AcpMessage} message */
  function send(message) {
    if (!connected) throw failure("disconnected");
    try {
      transport.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
    } catch {
      disconnect(failure("disconnected"));
      throw failure("disconnected");
    }
  }

  /** @param {string} method @param {AcpMessage} params @param {(message: AcpMessage) => void} [accept]
   * @returns {Promise<AcpMessage>} */
  function request(method, params, accept) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { reject, resolve(message) {
        try {
          accept?.(message);
          resolve(message);
        } catch {
          reject(failure("protocol"));
          disconnect(failure("protocol"));
        }
      } });
      send({ id, method, params });
    });
  }

  /** @param {string | number} id @param {Permission} entry @param {string | null} optionId */
  function answer(id, entry, optionId) {
    if (!connected || permissions.get(id) !== entry) return;
    permissions.delete(id);
    const outcome = optionId !== null && entry.ids.has(optionId)
      ? { outcome: "selected", optionId } : { outcome: "cancelled" };
    if (outcome.outcome === "cancelled") entry.signal.abort();
    send({ id, result: { outcome } });
  }

  /** @param {(row: Permission) => boolean} matches */
  function dismiss(matches) {
    for (const [id, row] of permissions) if (matches(row)) answer(id, row, null);
  }

  /** @param {string | number} requestId @param {AcpMessage} params */
  function permission(requestId, params) {
    const { sessionId, toolCall, options } = params;
    id(sessionId);
    if (permissions.has(requestId)) throw failure("protocol");
    if (!object(toolCall) || !Array.isArray(options)) throw failure("protocol");
    id(toolCall.toolCallId);
    const choices = options.map(value => {
      if (!object(value)) throw failure("protocol");
      id(value.optionId);
      return value.optionId;
    });
    uniqueIds(choices);
    const entry = { subject: sessionId, ids: new Set(choices), signal: new AbortController() };
    permissions.set(requestId, entry);
    if (current(sessionId).root.phase !== "live" || !onPermission) {
      answer(requestId, entry, null);
      return;
    }
    /** @type {AcpPermission} */
    const question = { requestId, sessionId, toolCall: { ...toolCall, toolCallId: toolCall.toolCallId }, options };
    Promise.resolve().then(() => entry.signal.signal.aborted ? null : onPermission(question, entry.signal.signal))
      .then(chosen => answer(requestId, entry, chosen), () => answer(requestId, entry, null))
      .catch(() => disconnect(failure("disconnected")));
  }

  /** @param {AcpMessage} params */
  function update(params) {
    const { sessionId, update } = params;
    id(sessionId);
    if (!object(update)) throw failure("protocol");
    const { sessionUpdate } = update;
    id(sessionUpdate);
    const { root } = current(sessionId);
    const historical = root.phase === "load";
    if (sessionUpdate === "subagent_update") {
      const child = update.sessionId;
      id(child);
      const previous = registry.get(child);
      if (!subagents || previous && previous.parent !== sessionId) throw failure("protocol");
      const node = previous ?? { root, parent: sessionId, announced: true, cancel: false, state: null };
      node.announced = true;
      registry.set(child, node);
      if (!historical) {
        if (Object.hasOwn(update, "capabilities")) {
          node.cancel = object(update.capabilities) && object(update.capabilities.cancel);
        }
        if (Object.hasOwn(update, "state")) {
          if (update.state !== null && (!object(update.state) || typeof update.state.state !== "string")) {
            throw failure("protocol");
          }
          node.state = /** @type {AcpSession["state"]} */ (structuredClone(update.state));
          if (node.state?.state === "idle" && node.state.stopReason === "cancelled") {
            dismiss(row => row.subject === child);
          }
        }
      }
    } else if (sessionUpdate === "session_message" || sessionUpdate === "session_message_chunk") {
      if (!subagents) throw failure("protocol");
      if (!historical) for (const endpoint of [update.senderSessionId, update.recipientSessionId]) {
        if (endpoint == null) continue;
        id(endpoint);
        current(endpoint);
      }
    }
    onUpdate?.({ sessionId, historical, update: { ...update, sessionUpdate } });
  }

  /** @param {unknown} frame */
  function receive(frame) {
    if (!object(frame) || frame.jsonrpc !== "2.0") throw failure("protocol");
    const { id, method, params, result, error } = frame;
    if (method === undefined) {
      const ticket = typeof id === "number" && pending.get(id);
      if (!ticket || typeof id !== "number" || object(result) === object(error)) throw failure("protocol");
      pending.delete(id);
      if (object(result)) ticket.resolve(result);
      else ticket.reject(failure(object(error) && typeof error.code === "number" ? error.code : "protocol"));
      return;
    }
    if (typeof method !== "string" || !object(params)) throw failure("protocol");
    if (id === undefined) {
      if (method === "session/update") update(params);
      if (method === "$/cancel_request" && requestId(params.requestId)) {
        const entry = permissions.get(params.requestId);
        if (entry) answer(params.requestId, entry, null);
      }
    } else if (!requestId(id)) throw failure("protocol");
    else if (method === "session/request_permission") permission(id, params);
    else send({ id, error: { code: -32601, message: "Method not supported" } });
  }

  async function read() {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let buffer = "";
    try {
      for await (const chunk of transport.stdout) {
        if (!connected) return;
        buffer += decoder.decode(chunk, { stream: true });
        let end;
        while (connected && (end = buffer.indexOf("\n")) >= 0) {
          if (end > 1048576) throw failure("frame_limit");
          receive(JSON.parse(buffer.slice(0, end)));
          buffer = buffer.slice(end + 1);
        }
        if (buffer.length > 1048576) throw failure("frame_limit");
      }
      if (buffer + decoder.decode()) throw failure("protocol");
      disconnect();
    } catch {
      disconnect(failure("protocol"));
    }
  }

  transport.stdin.on("error", () => disconnect(failure("disconnected")));
  void read();
  let handshake;
  try {
    handshake = await request("initialize", { protocolVersion: 1, clientCapabilities: subagents ? { subagents: {} } : {} });
    if (handshake.protocolVersion !== 1 || !object(handshake.agentCapabilities)) throw failure("version");
  } catch (error) {
    disconnect(failure("version"));
    throw error;
  }
  const capabilities = handshake.agentCapabilities;
  const management = object(capabilities.sessionCapabilities) ? capabilities.sessionCapabilities : {};

  /** @param {Root} root */
  function reset(root) {
    for (const entry of registry.values()) {
      if (entry.root === root && entry.parent !== null) {
        entry.announced = false;
        entry.cancel = false;
        entry.state = null;
      }
    }
  }

  /** @param {"load"|"resume"} method @param {string} sessionId @param {string} cwd */
  async function attach(method, sessionId, cwd) {
    const root = parent(sessionId, true);
    if (method === "load" ? capabilities.loadSession !== true : !object(management.resume)) throw failure("unsupported");
    if (root.prompting) throw failure("busy");
    const params = { sessionId, ...directory(cwd) };
    root.phase = method;
    reset(root);
    dismiss(row => registry.get(row.subject)?.root === root);
    try {
      await request("session/" + method, params, () => { root.phase = "live"; });
    } catch (error) {
      root.phase = "inactive";
      reset(root);
      throw error;
    }
  }

  return {
    protocolVersion: 1,
    capabilities: structuredClone(capabilities),
    closed,
    sessions() {
      return Array.from(registry, ([sessionId, entry]) => {
        const active = entry.announced && entry.root.phase === "live";
        return { sessionId, parent: entry.parent, root: entry.root.id, active,
          canCancel: active && entry.cancel, state: active ? structuredClone(entry.state) : null };
      });
    },
    async newSession(cwd) {
      const result = await request("session/new", directory(cwd), result => {
        id(result.sessionId);
        register(result.sessionId, "live");
      });
      return /** @type {string} */ (result.sessionId);
    },
    load: (sessionId, cwd) => attach("load", sessionId, cwd),
    resume: (sessionId, cwd) => attach("resume", sessionId, cwd),
    async prompt(sessionId, text) {
      const root = parent(sessionId);
      id(text, "prompt");
      if (root.prompting) throw failure("busy");
      root.prompting = true;
      try {
        const response = await request("session/prompt", { sessionId, prompt: [{ type: "text", text }] });
        id(response.stopReason, "stop reason");
        return /** @type {AcpMessage & { stopReason: string }} */ (response);
      } finally {
        root.prompting = false;
      }
    },
    cancel(sessionId) {
      const entry = registry.get(sessionId);
      if (!entry?.announced || entry.root.phase !== "live" || !entry.cancel) throw failure("restricted");
      send({ method: "session/cancel", params: { sessionId } });
      dismiss(row => row.subject === sessionId);
    },
    async closeSession(sessionId) {
      const root = parent(sessionId);
      if (!object(management.close)) throw failure("unsupported");
      root.phase = "closing";
      dismiss(row => registry.get(row.subject)?.root === root);
      try {
        await request("session/close", { sessionId }, () => { root.phase = "inactive"; });
      } finally {
        root.phase = "inactive";
        reset(root);
      }
    },
    disconnect: () => disconnect(),
  };
}
