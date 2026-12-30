import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const record = event => appendFileSync(process.argv[2], JSON.stringify(event) + "\n", { flush: true });
const tasks = new Map(), work = new Map();
const config = { version: "1.0", streaming: true };
const text = "text/plain";
const mime = "application/a2a+json";
const server = createServer(async (request, response) => {
  const reply = (data, status = 200, type = mime) => {
    response.writeHead(status, { "content-type": type });
    response.end(JSON.stringify(data));
  };
  const { method, url } = request;
  if (url === "/.well-known/agent-card.json") {
    return reply({
      name: "Number lists", description: "Sort or count inputs and revise earlier numeric lists.", version: "1.0.0",
      supportedInterfaces: [{ url: config.wrongEndpoint ? endpoint + "/other" : endpoint,
        protocolBinding: "HTTP+JSON", protocolVersion: config.version }],
      capabilities: { streaming: config.streaming, extensions: config.requiredExtension
        ? [{ uri: "https://example.invalid/mandatory", required: true }] : [] },
      defaultInputModes: [text], defaultOutputModes: [text, "application/json"],
      skills: [{ id: "numbers", name: "List operations", description: "Sort and count", tags: ["list"] }],
    }, 200, "application/json");
  }
  assert.equal(request.headers["a2a-version"], "1.0");
  const path = url.slice("/api".length);
  if (path.startsWith("/tasks/")) {
    const id = path.slice(7).split(":")[0];
    const item = tasks.get(id);
    if (!item) return reply({ type: "about:blank", title: "Missing task", status: 404 }, 404, "application/problem+json");
    if (method === "POST") {
      assert.equal(path, "/tasks/" + id + ":cancel");
      const { timer } = work.get(id);
      clearTimeout(timer);
      work.delete(id);
      item.status = { state: "TASK_STATE_CANCELED" };
      record({ kind: "cancel", task: id });
    } else record({ kind: "get", task: id });
    return reply(item);
  }
  assert.equal(method, "POST");
  assert.ok(["/message:send", "/message:stream"].includes(path));
  assert.equal(request.headers["content-type"], mime);
  let bytes = "";
  for await (const chunk of request) bytes += chunk;
  const { message } = JSON.parse(bytes);
  assert.equal(message.role, "ROLE_USER");
  const { parts, messageId, referenceTaskIds, taskId } = message;
  let [action, ...args] = parts[0].text.split(" ");
  const contextId = config.crossContext ? randomUUID() : message.contextId ?? randomUUID();
  if (action === "count") {
    record({ kind: "count", messageId, contextId });
    return reply({ message: { role: "ROLE_AGENT", contextId, messageId: randomUUID(),
      parts: [{ text: String(args.length) }] } });
  }
  let task, numbers;
  if (taskId) {
    task = tasks.get(taskId);
    assert.equal(task.contextId, contextId);
    numbers = work.get(taskId).numbers;
    if (task.status.state === "TASK_STATE_INPUT_REQUIRED") numbers.push(Number(action));
    else {
      assert.equal(task.status.state, "TASK_STATE_AUTH_REQUIRED");
      assert.equal(action, "continue");
    }
    record({ kind: "resume", messageId, task: task.id });
    action = "sort";
  } else {
    task = { id: randomUUID(), contextId, status: { state: "TASK_STATE_WORKING" } };
    numbers = args.map(Number);
    if (action === "add") {
      const prior = tasks.get(referenceTaskIds[0]);
      assert.equal(prior.contextId, task.contextId);
      assert.equal(prior.artifacts[0].artifactId, parts[1].data.artifactId);
      numbers.push(...prior.artifacts[0].parts[0].data);
      record({ kind: "revision", messageId, prior: prior.id });
    }
    record({ kind: "start", messageId, task: task.id, endpoint });
    tasks.set(task.id, task);
  }
  assert.ok(numbers.every(Number.isSafeInteger));
  function finish() {
    const data = numbers.sort((a, b) => a - b);
    task.artifacts = [{ artifactId: randomUUID(), parts: [{ data }] }];
    task.status = { state: "TASK_STATE_COMPLETED" };
    work.delete(task.id);
    record({ kind: "result", task: task.id, data });
  }
  if (action === "hold") {
    work.set(task.id, { numbers, timer: setTimeout(finish, 60000) });
    return reply({ task });
  }
  if (action === "input" || action === "authorize") {
    work.set(task.id, { numbers });
    task.status = { state: action === "input" ? "TASK_STATE_INPUT_REQUIRED" : "TASK_STATE_AUTH_REQUIRED" };
    return reply({ task });
  }
  if (path === "/message:stream") {
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = obj => response.write("data: " + JSON.stringify(obj) + "\r\n\r\n");
    send({ task });
    finish();
    if (!config.interrupt) {
      send({ artifactUpdate: { taskId: config.crossTask ? randomUUID() : task.id,
        contextId, artifact: task.artifacts[0], lastChunk: true } });
      send({ statusUpdate: { taskId: task.id, contextId, status: task.status } });
    }
    response.end();
  } else {
    finish();
    if (config.loseReply) response.destroy();
    else reply({ task });
  }
});
server.listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
const endpoint = "http://127.0.0.1:" + server.address().port + "/api";
process.on("message", changes => {
  if (changes.evict) tasks.delete(changes.evict);
  Object.assign(config, changes);
  process.send("updated");
});
process.send(endpoint);
