/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { McpCapabilities, McpOptions, McpClient, McpReceipt, McpStdio, McpAnswer } from "../agentkernel/mcp.js" */
import { canonical } from "../core/wire.js";
import { id } from "../core/graph.js";
import { transaction } from "../store/transaction.js";
import { checkJournal } from "../store/migration.js";
import { complete, fault, object, resourceResult, rpcError, stdio, toolResult } from "./mcp-wire.js";

const modern = "2026-07-28";
const legacy = "2025-11-25";
const extension = "io.modelcontextprotocol/tasks";
const clientInfo = { name: "agentkernel", version: "2" };
const terminal = new Set(["completed", "cancelled", "failed"]);

/** @typedef {Extract<McpReceipt, {kind:"task"}>} Handle */
/** @typedef {{receipt: McpReceipt, after: number, prompts: Record<string,string>,
 * answers: Record<string,{value:string,status:"sending" | "accepted" | "retry"}>}} RecordState */
/** @typedef {{key: string, previous: string, state: RecordState}} Entry */

/** @param {unknown} item */
function record(item) {
  return item !== null && typeof item === "object" && !Array.isArray(item);
}

/** @param {Record<string,unknown>} value @param {McpCapabilities["version"]} version @returns {McpCapabilities} */
function features(value, version) {
  complete(value);
  const { capabilities } = value;
  object(capabilities);
  const extensions = capabilities.extensions ?? {};
  object(extensions);
  return Object.freeze({ version, tools: record(capabilities.tools), resources: record(capabilities.resources),
    tasks: version === modern && record(extensions[extension]) });
}

/** @param {Record<string,unknown>} value @param {RecordState} state @returns {Handle} */
function observe(value, state) {
  const previous = state.receipt;
  const { taskId, status, createdAt, lastUpdatedAt, ttlMs, pollIntervalMs = 0, resultType, ...rest } = value;
  id(taskId);
  if (typeof status !== "string" || (!terminal.has(status) && !["working", "input_required"].includes(status)) ||
      typeof createdAt !== "string" || typeof lastUpdatedAt !== "string" ||
      !(Date.parse(lastUpdatedAt) >= Date.parse(createdAt)) ||
      (ttlMs !== null && (typeof ttlMs !== "number" || !Number.isSafeInteger(ttlMs) || ttlMs < 0)) ||
      typeof pollIntervalMs !== "number" || !Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 0) {
    throw fault("protocol");
  }
  const detailed = previous.kind === "task";
  if (detailed) {
    if (taskId !== previous.task.taskId || createdAt !== previous.task.createdAt ||
        Date.parse(lastUpdatedAt) < Date.parse(previous.task.lastUpdatedAt) ||
        (terminal.has(previous.task.status) && previous.task.status !== status)) throw fault("protocol");
    if (status === "completed") toolResult(rest.result);
    else if (status === "failed") rpcError(rest.error);
    else if (status === "input_required") {
      const pending = rest.inputRequests;
      object(pending);
      if (!Object.keys(pending).length) throw fault("protocol");
      for (const [key, prompt] of Object.entries(pending)) {
        id(key);
        object(prompt);
        object(prompt.params);
        if (prompt.method !== "elicitation/create" || (prompt.params.mode ?? "form") !== "form") {
          throw fault("unsupported");
        }
        object(prompt.params.requestedSchema);
        const signature = canonical(prompt);
        if (Object.hasOwn(state.prompts, key) && state.prompts[key] !== signature) throw fault("protocol");
        state.prompts = { ...state.prompts, [key]: signature };
        if (Object.hasOwn(state.answers, key) && state.answers[key].status === "sending") {
          state.answers[key].status = "retry";
        }
      }
    }
    if (("error" in rest) !== (status === "failed") || ("result" in rest) !== (status === "completed") ||
        ("inputRequests" in rest) !== (status === "input_required")) throw fault("protocol");
  } else {
    delete rest.result;
    delete rest.error;
    delete rest.inputRequests;
  }
  state.after = Date.now() + pollIntervalMs;
  const task = { taskId, status, createdAt, lastUpdatedAt, ttlMs, pollIntervalMs, ...rest };
  return /** @type {Handle} */ ({ ...previous, kind: "task", detailed, task });
}

/** Recheck results written by older decoders without authorizing another call.
 * @param {McpReceipt} receipt @returns {McpReceipt} */
function storedReceipt(receipt) {
  try {
    if (receipt.kind === "result" || receipt.kind === "tool_error") toolResult(receipt.result);
    if (receipt.kind === "task" && receipt.detailed && receipt.task.status === "completed") {
      toolResult(receipt.task.result);
    }
    return receipt;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "protocol")) throw error;
    if (receipt.kind === "task" && receipt.detailed && receipt.task.status === "completed") {
      const { result, ...task } = receipt.task;
      return { ...receipt, detailed: false, task };
    }
    const { operation, context, message, requestId, version } = receipt;
    return { kind: "unknown", operation, context, message, requestId, version };
  }
}

/** @param {McpAnswer} answer */
function validateAnswer(answer) {
  if (!["accept", "decline", "cancel"].includes(answer.action)) throw fault("protocol");
  if (answer.action !== "accept") {
    if ("content" in answer) throw fault("protocol");
    return;
  }
  object(answer.content);
  for (const value of Object.values(answer.content)) {
    if (["string", "number", "boolean"].includes(typeof value)) continue;
    if (!Array.isArray(value) || value.some(v => typeof v !== "string")) throw fault("protocol");
  }
}

/** @param {Connection} db @param {McpStdio} channel @param {McpOptions} options @returns {Promise<McpClient>} */
export async function connectMcp(db, channel, { identity: binding, authorize, timeoutMs = 30_000, allowLegacy = true }) {
  const identity = Object.freeze({ ...binding });
  const { scope, principal, server, generation } = identity;
  for (const field of [scope, principal, server]) id(field);
  if (!Number.isSafeInteger(generation) || generation < 1 || !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 || timeoutMs > 2_147_483_647) throw fault("invalid");
  const issuer = canonical(identity);
  /** @param {string} method @param {string} [target] */
  function check(method, target = server) {
    if (db.isTransaction) throw fault("uncommitted");
    if (authorize(identity, method, target) !== true) throw fault("denied");
  }
  check("server/discover");
  checkJournal(db);
  db.exec("CREATE TABLE IF NOT EXISTS agentkernel_mcp(" +
    "operation TEXT PRIMARY KEY, issuer TEXT NOT NULL, request TEXT NOT NULL, state TEXT NOT NULL, task TEXT UNIQUE) STRICT");
  const load = db.prepare("SELECT issuer,request,state FROM agentkernel_mcp WHERE operation=?");
  const update = db.prepare("UPDATE agentkernel_mcp SET state=?,task=nullif(?,'') WHERE operation=? AND state=?");
  /** @type {McpCapabilities | undefined} */
  let caps;
  let discovering = false;
  const wire = stdio(channel, timeoutMs, () => { caps = undefined; });

  function next() {
    const key = db.prepare("SELECT lower(hex(randomblob(16))) AS key").get()?.key;
    if (typeof key !== "string") throw fault("invalid");
    return key;
  }
  /** @param {string} method @param {object} params @param {string} target @param {string} [key] */
  async function rpc(method, params, target, key = next()) {
    check(method, target);
    const known = caps;
    const advertise = method === "server/discover" || known?.tasks;
    const _meta = {
      "io.modelcontextprotocol/protocolVersion": modern,
      "io.modelcontextprotocol/clientInfo": clientInfo,
      "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} },
        ...(advertise && { extensions: { [extension]: {} } }) },
    };
    const body = method === "initialize" || known?.version === legacy ? params : { ...params, _meta };
    const result = await wire.request(key, method, body);
    check(method, target);
    if (known !== caps) throw fault("stale");
    return result;
  }
  async function discover() {
    if (discovering) throw fault("busy");
    if (caps?.version === legacy) throw fault("unsupported");
    const first = caps === undefined;
    discovering = true;
    caps = undefined;
    try {
      const result = await rpc("server/discover", {}, server);
      if (!Array.isArray(result.supportedVersions) || !result.supportedVersions.includes(modern)) {
        throw fault("unsupported");
      }
      return caps = features(result, modern);
    } catch (error) {
      if (!first || !allowLegacy || !(error instanceof Error && "code" in error && error.code === -32601)) throw error;
      const response = await rpc("initialize", { protocolVersion: legacy, capabilities: {}, clientInfo }, server);
      if (response.protocolVersion !== legacy) throw fault("unsupported");
      caps = features(response, legacy);
      wire.notify("notifications/initialized", {});
      return caps;
    } finally {
      discovering = false;
    }
  }
  try { await discover(); } catch (error) { wire.close(); throw error; }

  /** @param {string} operation */
  function operationKey(operation) {
    id(operation);
    return canonical([scope, operation]);
  }
  /** @param {string} key @param {string} [request] @returns {Entry} */
  function existing(key, request) {
    const entry = load.get(key);
    if (!entry || entry.issuer !== issuer || typeof entry.state !== "string" ||
        (request && entry.request !== request)) throw fault("conflict");
    const state = JSON.parse(entry.state);
    state.receipt = storedReceipt(state.receipt);
    return { key, previous: entry.state, state };
  }
  /** @param {Entry} entry @param {McpReceipt} receipt */
  function save(entry, receipt) {
    const { key, previous, state } = entry;
    const task = receipt.kind === "task" ? receipt.task.taskId : receipt.kind === "expired" ? receipt.taskId : null;
    state.receipt = receipt;
    const encoded = canonical(state);
    const result = update.run(encoded, task ? canonical([issuer, task]) : "", key, previous);
    if (Number(result.changes) !== 1) throw fault("stale");
    entry.previous = encoded;
    return receipt;
  }
  /** @param {string} operation @param {string} method */
  function ongoing(operation, method) {
    check(method, operation);
    const entry = existing(operationKey(operation));
    const { receipt } = entry.state;
    if (receipt.kind !== "task") throw fault("conflict");
    if (!caps?.tasks || receipt.version !== caps.version) throw fault("unsupported");
    return { entry, receipt };
  }
  return {
    capabilities() {
      if (!caps) throw fault("unsupported");
      return caps;
    },
    discover,
    close() { caps = undefined; wire.close(); },
    async call(input) {
      const request = canonical(input);
      const { operation, message, context, tool } = input;
      for (const value of [operation, message, context, tool]) id(value);
      object(input.arguments);
      check("tools/call", tool);
      if (!caps?.tools) throw fault("unsupported");
      const version = caps.version;
      const key = operationKey(operation);
      const entry = transaction(db, () => {
        if (load.get(key)) return existing(key, request).state.receipt;
        const receipt = { kind: "unknown", operation, message, context, requestId: next(), version };
        const previous = canonical({ receipt, after: 0, prompts: {}, answers: {} });
        db.prepare("INSERT INTO agentkernel_mcp(operation,issuer,request,state) VALUES(?,?,?,?)")
          .run(key, issuer, request, previous);
        return existing(key);
      });
      if ("kind" in entry) return entry;
      const { receipt } = entry.state;
      const result = await rpc("tools/call", { name: tool, arguments: input.arguments }, tool, receipt.requestId);
      if (result.resultType === "task") {
        if (!caps?.tasks) throw fault("protocol");
        return save(entry, observe(result, entry.state));
      }
      const completed = toolResult(result);
      return save(entry, { ...receipt, kind: completed.isError ? "tool_error" : "result", result: completed });
    },
    async readResource(uri) {
      id(uri);
      if (!caps?.resources) throw fault("unsupported");
      return resourceResult(await rpc("resources/read", { uri }, uri));
    },
    async get(operation) {
      const { entry, receipt } = ongoing(operation, "tasks/get");
      if (receipt.detailed && terminal.has(receipt.task.status)) return receipt;
      if (entry.state.after > Date.now()) throw fault("poll_interval");
      const { taskId, createdAt, ttlMs } = receipt.task;
      try {
        const result = await rpc("tasks/get", { taskId }, taskId);
        complete(result);
        return save(entry, observe(result, entry.state));
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === -32602) ||
            ttlMs === null || Date.now() < Date.parse(createdAt) + ttlMs) throw error;
        return save(entry, { kind: "expired", taskId, operation, context: receipt.context,
          message: receipt.message, requestId: receipt.requestId, version: receipt.version });
      }
    },
    async answer(operation, taskId, key, reply) {
      id(key);
      const { entry, receipt } = ongoing(operation, "tasks/update");
      if (receipt.task.taskId !== taskId || !receipt.detailed || receipt.task.status !== "input_required" ||
          !Object.hasOwn(receipt.task.inputRequests, key)) throw fault("conflict");
      validateAnswer(reply);
      const encoded = canonical(reply);
      if (Object.hasOwn(entry.state.answers, key)) {
        const prior = entry.state.answers[key];
        if (prior.value !== encoded) throw fault("conflict");
        if (prior.status === "accepted") return receipt;
        if (prior.status !== "retry") throw fault("unknown");
      }
      check("tasks/update", taskId);
      entry.state.answers = { ...entry.state.answers, [key]: { value: encoded, status: "sending" } };
      save(entry, receipt);
      const result = await rpc("tasks/update", { taskId, inputResponses: { [key]: reply } }, taskId);
      complete(result);
      entry.state.answers[key].status = "accepted";
      return save(entry, receipt);
    },
    async cancel(operation, taskId) {
      const { entry, receipt } = ongoing(operation, "tasks/cancel");
      if (receipt.task.taskId !== taskId) throw fault("conflict");
      if (receipt.cancellation || terminal.has(receipt.task.status)) return receipt;
      check("tasks/cancel", taskId);
      save(entry, { ...receipt, cancellation: "requested" });
      const result = await rpc("tasks/cancel", { taskId }, taskId);
      complete(result);
      return save(entry, { ...receipt, cancellation: "acknowledged" });
    },
  };
}
