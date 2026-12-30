import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , dir, mode] = process.argv;
const modern = "2026-07-28";
const extension = "io.modelcontextprotocol/tasks";
const legacy = mode === "legacy";
const db = new DatabaseSync(join(dir, "expenses.sqlite"));
db.exec("CREATE TABLE IF NOT EXISTS posted(id TEXT PRIMARY KEY, amount INTEGER, city TEXT);" +
  "CREATE TABLE IF NOT EXISTS bills(id TEXT PRIMARY KEY, state TEXT NOT NULL)");
const post = db.prepare("INSERT INTO posted VALUES(?,?,?)");
const save = db.prepare("INSERT OR REPLACE INTO bills VALUES(?,?)");
const find = db.prepare("SELECT state FROM bills WHERE id=?");
const archive = item => appendFileSync(join(dir, "traffic.jsonl"), JSON.stringify(item) + "\n", { flush: true });
const ok = result => ({ result: legacy ? result : { ...result, resultType: "complete" } });
const error = (code, message) => ({ error: { code, message } });
const content = text => ({ content: [{ type: "text", text: String(text) }] });
const unknown = { type: "example.org/ledger", text: "receipt" };
const form = (message, type) => ({
  method: "elicitation/create",
  params: { mode: "form", message, requestedSchema: { type: "object",
    properties: { value: { type } }, required: ["value"] } },
});
const summary = task => ({
  taskId: task.id, status: task.status, createdAt: task.created, lastUpdatedAt: task.updated,
  ttlMs: task.tool === "expire" ? 0 : null, pollIntervalMs: 0,
});
let initialized = false;
function processRequest({ id, method, params }) {
  assert.ok(id && typeof id === "string");
  const version = params?._meta?.["io.modelcontextprotocol/protocolVersion"];
  const caps = params?._meta?.["io.modelcontextprotocol/clientCapabilities"];
  if (method === "server/discover" && legacy) return error(-32601, "Unknown method");
  if (legacy && method === "initialize") {
    assert.equal(params.protocolVersion, "2025-11-25");
    return ok({ protocolVersion: params.protocolVersion, capabilities: { tools: {}, resources: {} },
      serverInfo: { name: "expenses", version: "1" } });
  }
  if (legacy) assert.ok(initialized);
  else assert.equal(version, modern);
  const tasks = !legacy && mode !== "unnegotiated" && !existsSync(join(dir, "disabled"));
  if (method === "server/discover") {
    const extensions = tasks ? { [extension]: {} } : { "example.org/other": {} };
    return ok({ supportedVersions: [mode === "version" ? "v0" : modern],
      capabilities: { tools: {}, resources: {}, extensions } });
  }
  if (method === "resources/read") {
    const value = db.prepare("SELECT coalesce(sum(amount),0) AS total FROM posted").get();
    if (params.uri !== "ledger://travel/total") return error(-32002, "No such resource");
    return ok({ contents: [{ uri: params.uri, mimeType: "text/plain", text: String(value.total) }] });
  }
  if (method === "tools/call") {
    const tool = params.name;
    const amount = params.arguments.amounts.reduce((sum, n) => sum + n, 0);
    if (tool === "sum") return ok(content(amount));
    if (tool === "attachments") {
      const uri = "ledger://travel/total";
      const text = String(amount);
      return ok({ content: [
        { type: "text", text },
        { type: "resource_link", uri, name: "total" },
        { type: "resource", resource: { uri, text } },
        { type: "resource", resource: { uri, blob: Buffer.from(text).toString("base64") } },
        { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" },
        { type: "audio", mimeType: "audio/wav", data: "UklGRg==" },
      ] });
    }
    if (tool === "invalid-block") return ok({ content: [...content(amount).content, params.arguments.block] });
    if (tool === "invalid") return ok({ isError: true, ...content("Invalid receipt") });
    if (tool === "instant") {
      post.run(id, amount, "travel");
      if (mode === "cut") process.exit(0);
      if (mode === "unknown-block") return ok({ content: [unknown] });
      return ok(content(amount));
    }
    if (mode === "tag") return { result: { resultType: "other", ...content(amount) } };
    if (tasks) assert.deepEqual(caps.extensions[extension], {});
    else if (mode !== "unnegotiated") return error(-32021, "Task support required");
    const now = new Date().toISOString();
    const task = { id: randomUUID(), tool, amount, status: "working", created: now, updated: now,
      questions: { amount: form("Confirm the total", "number"), city: form("Enter city", "string") } };
    save.run(task.id, JSON.stringify(task));
    return { result: { resultType: "task", ...summary(task),
      ...(mode === "unknown-block" && { result: { content: [unknown] } }) } };
  }
  const data = find.get(params.taskId);
  if (!data) return error(-32602, "Task not found");
  const task = JSON.parse(data.state);
  if (method === "tasks/cancel") {
    task.cancel = true;
    save.run(task.id, JSON.stringify(task));
    return ok({});
  }
  if (method === "tasks/update") {
    if (mode === "cut-update") process.exit(0);
    for (const [key, answer] of Object.entries(params.inputResponses)) {
      assert.ok(Object.hasOwn(task.questions, key));
      const value = answer.content?.value;
      if (answer.action !== "accept" || (key === "amount" && value !== task.amount)) task.cancel = true;
      if (key === "city") task.city = value;
      delete task.questions[key];
    }
    save.run(task.id, JSON.stringify(task));
    return ok({});
  }
  if (method !== "tasks/get") return error(-32601, "Unknown method");
  if (task.tool === "expire") {
    db.prepare("DELETE FROM bills WHERE id=?").run(task.id);
    return error(-32602, "Task expired");
  }
  db.exec("BEGIN IMMEDIATE");
  if (task.tool === "fail") {
    task.status = "failed";
    task.error = { code: -32603, message: "Ledger offline" };
  } else if (task.cancel && task.tool !== "late") task.status = "cancelled";
  else if (task.tool !== "late" && Object.keys(task.questions).length) task.status = "input_required";
  else if (task.status !== "completed") {
    const city = task.city ?? "travel";
    post.run(task.id, task.amount, city);
    task.status = "completed";
    task.result = { ...content(city + ":" + task.amount), resultType: "complete" };
  }
  task.updated = new Date().toISOString();
  save.run(task.id, JSON.stringify(task));
  db.exec("COMMIT");
  if (mode === "cut-get") process.exit(0);
  return ok({ ...summary(task),
    ...(task.status === "input_required" && { inputRequests: task.questions }),
    ...(task.result && { result: mode === "unknown-block" ? { ...task.result, content: [unknown] } : task.result }),
    ...(task.error && { error: task.error }),
    ...(mode === "cross" && { taskId: randomUUID() }) });
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const request = JSON.parse(line);
  archive({ in: request });
  assert.equal(request.jsonrpc, "2.0");
  if (request.method === "notifications/initialized") {
    initialized = true;
    continue;
  }
  const response = { jsonrpc: "2.0", id: mode === "identity" && request.method === "tools/call"
    ? randomUUID() : request.id, ...processRequest(request) };
  archive({ out: response });
  process.stdout.write(JSON.stringify(response) + "\n");
}
db.close();
