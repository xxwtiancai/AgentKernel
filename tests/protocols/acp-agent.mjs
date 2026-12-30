import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";

const [, , frames, mode] = process.argv;
let supportsChildren = false;
let sessions;
let values;
const outstanding = new Map();

function log(entry) {
  appendFileSync(frames, JSON.stringify({ pid: process.pid, ...entry }) + "\n", { flush: true });
}

function send(message) {
  const frame = { jsonrpc: "2.0", ...message };
  log({ sent: frame });
  process.stdout.write(JSON.stringify(frame) + "\n");
}

function update(sessionId, update) {
  send({ method: "session/update", params: { sessionId, update } });
}

function status(child, state, capabilities) {
  const parent = child === "total" ? "group" : "root";
  update(sessions[parent], { sessionUpdate: "subagent_update", sessionId: sessions[child],
    state, ...(capabilities !== undefined && { capabilities }) });
}

function announce(current) {
  status("group", { state: current ? "running" : "unknown" }, current ? { cancel: {} } : null);
  for (const job of ["total", "maximum"]) {
    status(job, { state: current ? "running" : "unknown" }, current ? { cancel: {} } : {});
    if (current) status(job, { state: "requires_action" });
  }
}

function ask(job) {
  const id = randomUUID();
  const sessionId = sessions[job];
  const senderSessionId = job === "total" ? sessions.group : sessions.root;
  update(sessionId, { sessionUpdate: "session_message", senderSessionId, recipientSessionId: sessionId,
    messageId: randomUUID(), content: [{ type: "text", text: JSON.stringify({ operation: job, values }) }] });
  outstanding.set(id, job);
  send({ id, method: "session/request_permission", params: {
    sessionId, toolCall: { toolCallId: "write", title: "Save " + job },
    options: [
      { optionId: "write", kind: "allow_once", name: "Write result once" },
      { optionId: "skip", kind: "reject_once", name: "Skip this write" },
    ],
  } });
}

function finish(job, stopReason) {
  const state = { state: "idle", stopReason };
  status(job, state, job === "total" ? {} : null);
  if (job === "total") status("group", state, { cancel: null });
}

function cancel(sessionId, closing = false) {
  for (const [id, job] of outstanding) {
    const waits = job === "total" && [sessions.group, sessions.root].includes(sessionId);
    if (closing || sessionId === sessions[job] || waits) {
      outstanding.delete(id);
      finish(job, "cancelled");
    }
  }
}

function answer(id, result) {
  const job = outstanding.get(id);
  if (!job) return;
  outstanding.delete(id);
  const outcome = result?.outcome;
  if (outcome?.outcome !== "selected" || outcome.optionId !== "write") return finish(job, "cancelled");
  const number = job === "total" ? values.reduce((a, b) => a + b, 0) : Math.max(...values);
  writeFileSync(job, String(number), { flag: "wx", flush: true });
  update(sessions[job], { sessionUpdate: "agent_message_chunk", content: { type: "text", text: String(number) } });
  finish(job, "end_turn");
}

for await (const line of createInterface({ input: process.stdin })) {
  const received = JSON.parse(line);
  log({ received });
  const { method, id, params } = received;
  const respond = result => send({ id, result });
  const reject = () => send({ id, error: { code: -32602, message: "Invalid session" } });
  if (!method) {
    answer(id, received.result);
  } else if (method === "initialize") {
    supportsChildren = !!params.clientCapabilities.subagents;
    respond({ protocolVersion: 1, agentInfo: { name: "number-summary", version: "1.0.0" }, authMethods: [],
      agentCapabilities: mode === "fresh-only" ? {} : {
        loadSession: true, sessionCapabilities: { resume: {}, close: {} },
      } });
  } else if (method === "session/new") {
    sessions = Object.fromEntries(["root", "group", "total", "maximum"].map(name => [name, randomUUID()]));
    writeFileSync("sessions.json", JSON.stringify(sessions), { flush: true });
    respond({ sessionId: sessions.root });
  } else if (method === "session/load" || method === "session/resume") {
    sessions = JSON.parse(readFileSync("sessions.json", "utf8"));
    if (sessions.root !== params.sessionId) {
      reject();
      continue;
    }
    const valid = params.cwd === process.cwd();
    if (supportsChildren) announce(method === "session/load" || !valid);
    if (valid) respond({});
    else reject();
  } else if (method === "session/prompt") {
    if (params.sessionId !== sessions.root) {
      reject();
      continue;
    }
    values = JSON.parse(params.prompt[0].text);
    if (!Array.isArray(values) || !values.length || !values.every(Number.isFinite)) {
      reject();
      continue;
    }
    if (supportsChildren) {
      announce(true);
      if (mode === "invalid-parent") {
        update(sessions.root, { sessionUpdate: "subagent_update", sessionId: sessions.total });
        continue;
      }
    } else {
      update(sessions.root, { sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: String(values.reduce((a, b) => a + b, 0)) } });
    }
    respond({ stopReason: "end_turn" });
    if (supportsChildren) {
      ask("total");
      ask("maximum");
    }
  } else if (method === "session/cancel") {
    cancel(params.sessionId);
  } else if (method === "session/close" && params.sessionId === sessions.root) {
    cancel(params.sessionId, true);
    respond({});
  } else if (id !== undefined) {
    reject();
  }
}
