import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { connectMcp } from "agentkernel-scheduler/mcp";

const server = fileURLToPath(new URL("./mcp-server.mjs", import.meta.url));
const identity = { scope: "org", principal: "manager", server: "expenses", generation: 2 };
const job = (operation, tool = "post") => ({
  operation, message: "bill/" + operation, context: "travel", tool, arguments: { amounts: [19, 23, 7] },
});
const accepted = value => ({ action: "accept", content: { value } });
const timeout = { timeout: 20000 };

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "expenses-mcp-"));
  const file = join(dir, "client.sqlite");
  const transcript = join(dir, "traffic.jsonl");
  const peers = [];
  const traffic = () => readFileSync(transcript, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  const count = method => traffic().filter(frame => frame.in?.method === method).length;
  t.after(async () => {
    for (const { child, exit, db } of peers) {
      if (child.exitCode === null && !child.signalCode) child.kill();
      await exit;
      if (db.isOpen) db.close();
    }
    if (existsSync(transcript)) t.diagnostic(JSON.stringify({ protocol: "MCP", frames: traffic() }));
    rmSync(dir, { recursive: true, force: true });
  });
  async function connect(mode = "modern", custom = {}) {
    const child = spawn(process.execPath, [server, dir, mode], {
      stdio: ["pipe", "pipe", "inherit"], env: { GITHUB_ACTIONS: process.env.GITHUB_ACTIONS },
    });
    const exit = once(child, "exit");
    const db = new DatabaseSync(file);
    peers.push({ child, exit, db });
    const client = await connectMcp(db, child, {
      identity, authorize: () => true, timeoutMs: 5000, ...custom,
    });
    return { client, child, exit, db };
  }
  return { dir, connect, traffic, count };
}

test("M10.4 modern discovery covers immediate calls, resource results and ordered wire identities", timeout, async t => {
  const { connect, traffic, count } = setup(t);
  const { client } = await connect();
  assert.deepEqual(client.capabilities(), { version: "2026-07-28", tasks: true, resources: true, tools: true });
  const request = job("a", "sum");
  const [first, repeat] = await Promise.all([client.call(request), client.call(request)]);
  assert.equal(first.kind, "result");
  assert.equal(first.result.content[0].text, "49");
  assert.equal(first.message, request.message);
  assert.equal(first.context, request.context);
  assert.equal(repeat.requestId, first.requestId);
  assert.deepEqual(await client.call(request), first);
  await assert.rejects(client.call({ ...request, context: "tax" }), { code: "conflict" });
  assert.equal(count("tools/call"), 1);
  assert.equal((await client.readResource("ledger://travel/total")).contents[0].text, "0");
  const calls = traffic().flatMap(row => row.in?.id ? [row.in] : []);
  assert.equal(new Set(calls.map(r => r.id)).size, calls.length);
  for (const call of calls) {
    assert.equal(call.params._meta["io.modelcontextprotocol/protocolVersion"], "2026-07-28");
  }
  assert.equal(calls.find(r => r.method === "tools/call").id, first.requestId);
});

test("M10.5 a durable task can be answered in reverse key order after reconnect without a second tool call", timeout, async t => {
  const { connect, count, traffic } = setup(t);
  const first = await connect();
  const request = job("dinner");
  const started = await first.client.call(request);
  assert.equal(started.kind, "task");
  assert.equal(started.task.status, "working");
  const taskId = started.task.taskId;
  const input = await first.client.get(request.operation);
  assert.deepEqual(Object.keys(input.task.inputRequests).sort(), ["amount", "city"]);
  await assert.rejects(first.client.answer("dinner", "wrong", "city", accepted("Tokyo")), { code: "conflict" });
  await assert.rejects(first.client.answer("dinner", taskId, "missing", accepted(50)), { code: "conflict" });
  await first.client.answer("dinner", taskId, "city", accepted("Tokyo"));
  await first.client.answer("dinner", taskId, "city", accepted("Tokyo"));
  await assert.rejects(first.client.answer("dinner", taskId, "city", accepted("Sydney")), { code: "conflict" });
  first.child.kill("SIGKILL");
  await first.exit;
  first.db.close();
  const { client } = await connect();
  const current = await client.get("dinner");
  assert.deepEqual(Object.keys(current.task.inputRequests), ["amount"]);
  await client.answer("dinner", taskId, "amount", accepted(49));
  const complete = await client.get("dinner");
  assert.equal(complete.task.status, "completed");
  assert.equal(complete.task.result.content[0].text, "Tokyo:49");
  assert.deepEqual(await client.get("dinner"), complete);
  assert.deepEqual(await client.call(request), complete);
  assert.equal((await client.readResource("ledger://travel/total")).contents[0].text, "49");
  assert.equal(count("tools/call"), 1);
  assert.equal(count("tasks/update"), 2);
  assert.equal(count("tasks/get"), 3);
  assert.ok(traffic().filter(f => f.in?.method.startsWith("tasks/")).every(f => f.in.params.taskId === taskId));
});

test("M10.5 task loss, expiry, failure, refusal and cancellation keep distinct meanings", timeout, async t => {
  const { connect, count } = setup(t);
  const { client } = await connect();
  await client.call(job("service-error", "fail"));
  assert.equal((await client.get("service-error")).task.error.code, -32603);
  await client.call(job("expired", "expire"));
  assert.equal((await client.get("expired")).kind, "expired");
  const pending = await client.call(job("cancel"));
  const signal = await client.cancel("cancel", pending.task.taskId);
  assert.equal(signal.cancellation, "acknowledged");
  assert.equal(signal.task.status, "working");
  await client.cancel("cancel", pending.task.taskId);
  assert.equal(count("tasks/cancel"), 1);
  assert.equal((await client.get("cancel")).task.status, "cancelled");
  const late = await client.call(job("settled", "late"));
  await client.cancel("settled", late.task.taskId);
  assert.equal((await client.get("settled")).task.status, "completed");
  assert.equal((await client.call(job("bad", "invalid"))).kind, "tool_error");
  assert.equal((await client.readResource("ledger://travel/total")).contents[0].text, "49");
});

test("M10.4 connection loss never dispatches a second tool effect", timeout, async t => {
  const { connect, count } = setup(t);
  const { client, exit } = await connect("cut");
  const request = job("lost", "instant");
  await assert.rejects(client.call(request), { code: "disconnected" });
  await exit;
  const next = (await connect()).client;
  assert.equal((await next.call(request)).kind, "unknown");
  assert.equal((await next.readResource("ledger://travel/total")).contents[0].text, "49");
  assert.equal(count("tools/call"), 1);
  assert.equal(count("tasks/cancel"), 0);
});

test("M10.5 losing a completed poll recovers by task ID after server and client restart", timeout, async t => {
  const { connect, count } = setup(t);
  const { client, exit, db } = await connect("cut-get");
  const task = await client.call(job("expense", "late"));
  await assert.rejects(client.get("expense"), { code: "disconnected" });
  await exit;
  db.close();
  const next = (await connect()).client;
  const observed = await next.get("expense");
  assert.equal(observed.task.taskId, task.task.taskId);
  assert.equal(observed.task.status, "completed");
  assert.equal((await next.readResource("ledger://travel/total")).contents[0].text, "49");
  assert.equal(count("tools/call"), 1);
  assert.equal(count("tasks/get"), 2);
  assert.equal(count("tasks/cancel"), 0);
});

test("M10.5 an input update lost before delivery is retried only after re-observing the pending key", timeout, async t => {
  const { connect, count } = setup(t);
  const { client, exit, db } = await connect("cut-update");
  const initial = await client.call(job("meal"));
  const task = initial.task.taskId;
  await client.get("meal");
  await assert.rejects(client.answer("meal", task, "city", accepted("Kyoto")), { code: "disconnected" });
  await exit;
  db.close();
  const next = (await connect()).client;
  await assert.rejects(next.answer("meal", task, "city", accepted("Kyoto")), { code: "unknown" });
  await next.get("meal");
  await assert.rejects(next.answer("meal", task, "city", accepted("York")), { code: "conflict" });
  await next.answer("meal", task, "city", accepted("Kyoto"));
  await next.answer("meal", task, "amount", accepted(49));
  assert.equal((await next.get("meal")).task.result.content[0].text, "Kyoto:49");
  assert.equal(count("tasks/update"), 3);
  assert.equal(count("tools/call"), 1);
});

test("M10.5 capability withdrawal does not clear the operation or permit a write", timeout, async t => {
  const { dir, connect, count } = setup(t);
  let allowed = true;
  const { client } = await connect("modern", { authorize: () => allowed });
  const started = await client.call(job("held"));
  writeFileSync(join(dir, "disabled"), "yes");
  assert.equal((await client.discover()).tasks, false);
  await assert.rejects(client.get("held"), { code: "unsupported" });
  await assert.rejects(client.cancel("held", started.task.taskId), { code: "unsupported" });
  assert.equal(count("tasks/get"), 0);
  assert.equal(count("tasks/cancel"), 0);
  const other = await connect("modern", { identity: { ...identity, generation: 3 } });
  await assert.rejects(other.client.call(job("held")), { code: "conflict" });
  allowed = false;
  await assert.rejects(client.call(job("denied", "sum")), { code: "denied" });
  assert.equal(count("tools/call"), 1);
});

test("M10.4 legacy initialization supports direct tools without inferring support for modern tasks", timeout, async t => {
  const { connect, count } = setup(t);
  const { client } = await connect("legacy");
  assert.equal(client.capabilities().version, "2025-11-25");
  assert.equal(client.capabilities().tasks, false);
  assert.equal((await client.call(job("calc", "sum"))).result.content[0].text, "49");
  assert.equal((await client.readResource("ledger://travel/total")).contents[0].text, "0");
  assert.equal(count("initialize"), 1);
  assert.equal(count("notifications/initialized"), 1);
});

test("M10.5 direct replies with unknown content preserve the original operation after a real charge", timeout, async t => {
  const { connect, count, traffic } = setup(t);
  const first = await connect("unknown-block");
  const request = job("rail", "instant");
  await assert.rejects(first.client.call(request), { code: "protocol" });
  first.child.kill();
  await first.exit;
  first.db.close();
  const { client } = await connect();
  const receipt = await client.call(request);
  assert.equal(receipt.kind, "unknown");
  assert.equal(receipt.requestId, traffic().find(f => f.in?.method === "tools/call").in.id);
  assert.equal((await client.readResource("ledger://travel/total")).contents[0].text, "49");
  assert.equal(count("tools/call"), 1);
});

test("M10.5 unknown content in a completed task leaves its ID available to poll after reconnect", timeout, async t => {
  const { connect, count } = setup(t);
  const first = await connect("unknown-block");
  const request = job("rail", "late");
  const ticket = await first.client.call(request);
  assert.equal(ticket.detailed, false);
  assert.equal("result" in ticket.task, false);
  await assert.rejects(first.client.get("rail"), { code: "protocol" });
  first.child.kill();
  await first.exit;
  first.db.close();
  const { client } = await connect();
  assert.deepEqual(await client.call(request), ticket);
  const receipt = await client.get("rail");
  assert.equal(receipt.task.taskId, ticket.task.taskId);
  assert.equal(receipt.task.status, "completed");
  assert.equal(receipt.task.result.content[0].text, "travel:49");
  assert.equal((await client.readResource("ledger://travel/total")).contents[0].text, "49");
  assert.equal(count("tools/call"), 1);
  assert.equal(count("tasks/get"), 2);
});

test("M10.5 upgrading an old receipt cannot turn an unsupported block into a trusted result", timeout, async t => {
  const { connect, count } = setup(t);
  const first = await connect();
  const request = job("old-direct", "instant");
  const direct = await first.client.call(request);
  const deferred = job("old-task", "late");
  await first.client.call(deferred);
  const terminal = await first.client.get(deferred.operation);
  first.child.kill();
  await first.exit;
  // The previous decoder accepted these two stored results.
  first.db.exec(`
    UPDATE agentkernel_mcp SET state = json_set(state, '$.receipt.result.content[0].type', 'vendor')
      WHERE json_extract(state, '$.receipt.kind') = 'result';
    UPDATE agentkernel_mcp SET state = json_set(state, '$.receipt.task.result.content[0].type', 'vendor')
      WHERE json_extract(state, '$.receipt.kind') = 'task';
  `);
  first.db.close();
  const { client } = await connect();
  const unknown = await client.call(request);
  assert.equal(unknown.kind, "unknown");
  assert.equal(unknown.requestId, direct.requestId);
  assert.equal("result" in unknown, false);
  const handle = await client.call(deferred);
  assert.equal(handle.detailed, false);
  assert.equal("result" in handle.task, false);
  const current = await client.get(deferred.operation);
  assert.equal(current.task.taskId, terminal.task.taskId);
  assert.equal(current.task.result.content[0].text, "travel:49");
  assert.equal(count("tools/call"), 2);
  assert.equal(count("tasks/get"), 2);
  assert.equal((await client.readResource("ledger://travel/total")).contents[0].text, "98");
});

test("M10.5 both MCP versions check every block and preserve supported attachments", timeout, async t => {
  const { connect } = setup(t);
  const uri = "ledger://travel/total";
  const invalid = [
    { type: "other", text: "extra" }, { type: "text", text: 49 },
    { type: "image", data: "MQ==" }, { type: "audio", mimeType: "audio/wav", data: "!" },
    { type: "resource_link", uri }, { type: "resource_link", name: "total" },
    { type: "resource", resource: { uri, text: "49", blob: "NDk=" } },
    { type: "resource", resource: { uri, blob: 49 } },
  ];
  for (const mode of ["modern", "legacy"]) {
    const { client } = await connect(mode);
    const result = await client.call(job(mode, "attachments"));
    assert.equal(result.kind, "result");
    assert.deepEqual(result.result.content.map(block => block.type),
      ["text", "resource_link", "resource", "resource", "image", "audio"]);
    assert.equal(result.result.content[3].resource.blob, "NDk=");
    for (const [number, block] of invalid.entries()) {
      const request = job(mode + number, "invalid-block");
      request.arguments.block = block;
      await assert.rejects(client.call(request), { code: "protocol" });
      assert.equal((await client.call(request)).kind, "unknown");
    }
  }
});

test("M10.5 reject wrong versions, opaque result variants, crossed task identities and unnegotiated tasks", timeout, async t => {
  const { connect } = setup(t);
  await assert.rejects(connect("version"), { code: "unsupported" });
  for (const mode of ["tag", "cross", "unnegotiated", "identity"]) {
    const { client } = await connect(mode);
    const invoke = client.call(job(mode));
    if (mode === "cross") {
      await invoke;
      await assert.rejects(client.get(mode), { code: "protocol" });
    } else await assert.rejects(invoke, { code: "protocol" });
  }
});
