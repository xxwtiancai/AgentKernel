import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openBoardClient } from "agentkernel-scheduler/board-http";
import { openBoard, openFlows } from "agentkernel-scheduler/sqlite";

const source = "source-1";
const scope = "work";
const denied = { code: "denied" };
const authority = (principal, ...permissions) => ({
  principal, scope, source, instance: principal + "-1", generation: 1, authorized: true, permissions,
});
const writer = authority("sender", "write");
const worker = authority("editor", "read", "claim");
const issue = (item, more = {}) => ({ item, kind: "create", title: "Edit " + item, id: "opened-" + item,
  revision: 1, workflow: "write", version: "v1", ...more });
const comment = (item, n) => ({ item, kind: "comment", id: "c" + n, body: "ref-" + n });

function fixture(t, guarded = false) {
  const dir = mkdtempSync(join(tmpdir(), "board-http-"));
  const path = join(dir, "work.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
    CREATE TABLE accounts (credential TEXT PRIMARY KEY, actor TEXT NOT NULL, enabled INTEGER NOT NULL) STRICT;
    CREATE TABLE jobs (run TEXT PRIMARY KEY, item TEXT NOT NULL, input TEXT NOT NULL) STRICT;
    CREATE TABLE publications (id TEXT PRIMARY KEY, item TEXT NOT NULL, run TEXT NOT NULL,
      revision INTEGER NOT NULL, head TEXT, kind TEXT NOT NULL) STRICT;
    CREATE TABLE blocked (item TEXT PRIMARY KEY) STRICT`);
  const tokens = new Map();
  for (const actor of [worker, writer, authority("reader", "read"), authority("other", "write"),
    authority("source", "manage", "receive"), authority("build", "check"),
    { ...authority("unrelated", "read"), source: "another-source" }]) {
    const credential = "Bearer " + randomUUID();
    tokens.set(actor.principal, credential);
    db.prepare("INSERT INTO accounts VALUES (?,?,1)").run(credential, JSON.stringify(actor));
  }
  const position = join(dir, "position.json");
  const save = mark => writeFileSync(position, JSON.stringify(mark));
  if (guarded) save({ generation: 1, revision: 0 });
  const options = guarded ? { authority: () => JSON.parse(readFileSync(position, "utf8")) } : undefined;
  const flows = openFlows(db, scope, options);
  const board = openBoard(db, scope, source, options);
  flows.define({ id: "write", version: "v1", initial: "edit", states: {
    edit: { id: "edit", worker: "editor", on: { submitted: { terminal: "done" } } },
  } });
  const processes = [];
  t.after(async () => {
    for (const { child, exit } of processes) {
      if (child.connected) child.send("stop");
      await exit;
    }
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function listen(mode = "normal") {
    const child = fork(new URL("./board-server.mjs", import.meta.url), [path, mode, guarded ? position : ""], {
      execArgv: [], env: { GITHUB_ACTIONS: process.env.GITHUB_ACTIONS }, timeout: 20000,
    });
    const exit = once(child, "exit");
    processes.push({ child, exit });
    const [port] = await Promise.race([once(child, "message"), exit]);
    assert.ok(Number.isInteger(port) && port > 0);
    const endpoint = "http://127.0.0.1:" + port;
    const client = principal => openBoardClient({
      endpoint, authorization: () => tokens.get(principal), timeoutMs: 5000,
    });
    return { endpoint, client, exit, pid: child.pid };
  }
  function setAccess(principal, enabled) {
    db.prepare("UPDATE accounts SET enabled=? WHERE credential=?").run(Number(enabled), tokens.get(principal));
  }
  function runStep(run) {
    const job = db.prepare("SELECT * FROM jobs WHERE run=?").get(run.id);
    assert.equal(job.item, run.item);
    const flow = flows.read(job.run);
    assert.deepEqual(JSON.parse(job.input), flow.input);
    const ticket = flows.claim(flow.pending[0], worker);
    assert.ok(ticket);
    return () => flows.complete(ticket, {
      ending: { outcome: "submitted" }, output: { head: flow.input.head, through: flow.input.through },
    }, worker);
  }
  const writes = () => db.prepare("SELECT * FROM publications ORDER BY rowid").all().map(row => ({ ...row }));
  return { db, listen, setAccess, runStep, board, flows, writes, tokens, save };
}

test("M14.4 authenticate the real HTTP caller on every operation and refuse incorrect contracts", async t => {
  const { listen, tokens, setAccess } = fixture(t);
  const { endpoint, client } = await listen();
  const read = client("reader");
  await assert.rejects(read.apply(issue("item")), denied);
  assert.equal(await client("source").apply(issue("item")), "applied");
  assert.equal(await client("source").apply(issue("item")), "duplicate");
  await assert.rejects(client("source").apply({ ...issue("item"), title: "replacement" }), { code: "conflict" });
  await assert.rejects(client("sender").read("item"), denied);
  await assert.rejects(client("unrelated").read("item"), denied);
  await assert.rejects(client("source").apply({ ...comment("item", 1), principal: "editor" }), { code: "invalid" });
  assert.equal((await read.read("item")).column, "ready");
  setAccess("reader", false);
  await assert.rejects(read.read("item"), denied);
  const request = async (auth, type, body) => fetch(endpoint + "/v1/board/read", {
    method: "POST", headers: { ...(auth && { Authorization: auth }), "Content-Type": type },
    body: JSON.stringify(body),
  });
  assert.equal((await request(null, "application/json", { item: "item" })).status, 401);
  const active = tokens.get("editor");
  assert.equal((await request(active, "text/plain", { item: "item" })).status, 415);
  assert.equal((await request(active, "application/json", { item: "item", role: "manager" })).status, 400);
  assert.equal((await request(active, "application/json", { item: "x".repeat(1024 * 1024) })).status, 413);
  assert.throws(() => openBoardClient({ endpoint: "http://example.invalid", authorization: () => active }));
});

test("M14.2 a comment arriving during a real claim creates one more turn in the same session", async t => {
  const { listen, db, runStep, board, flows } = fixture(t);
  const { client } = await listen();
  const input = client("source"), editor = client("editor");
  await input.apply(issue("note", { thread: "primary" }));
  await input.apply(comment("note", 1));
  const runs = await Promise.all([editor.claim("note", "first"), editor.claim("note", "first")]);
  assert.deepEqual(runs[0], runs[1]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM jobs").get().n, 1);
  const [first] = runs;
  assert.equal(await editor.claim("note", "concurrent"), null);
  const complete = runStep(first);
  assert.equal(await input.apply(comment("note", 2)), "applied");
  assert.equal(await input.apply(comment("note", 2)), "duplicate");
  complete();
  assert.equal(await editor.finish("note", first.id), "continued");
  assert.equal(await editor.finish("note", first.id), "duplicate");
  assert.equal(board.take("note", writer), undefined);
  const second = await editor.claim("note", "continuation");
  assert.notEqual(first.id, second.id);
  assert.equal(first.session, second.session);
  assert.deepEqual(flows.read(second.id).input.comments, [{ id: "c2", principal: "source", body: "ref-2" }]);
  assert.deepEqual(await editor.claim("note", "first"), first);
  assert.equal(db.prepare("SELECT count(*) AS n FROM jobs").get().n, 2);
  runStep(second)();
  assert.equal(await editor.finish("note", second.id), "done");
  const attempt = board.take("note", writer);
  const report = await client("sender").publish(attempt);
  assert.equal(report.kind, "accepted");
  assert.deepEqual(report.write, attempt);
  assert.equal((await client("reader").read("note")).publication.run, second.id);
});

test("M14.3 new PR head, checked revision, revocation and rejected publication cannot share authority", async t => {
  const { db, listen, setAccess, runStep, board, writes } = fixture(t);
  const { client } = await listen();
  const input = client("source"), editor = client("editor"), sender = client("sender");
  await input.apply(issue("pr", { head: "before" }));
  const check = (revision, head) => client("build").apply({ kind: "check", item: "pr", revision, head,
    sequence: 1, id: "build-" + revision, passed: true });
  async function reviewed(revision, head) {
    const run = await editor.claim("pr", head);
    runStep(run)();
    assert.equal(await editor.finish("pr", run.id), "review");
    assert.equal(await check(revision, head), "applied");
    return board.take("pr", writer);
  }
  const old = await reviewed(1, "before");
  await input.apply({ kind: "head", item: "pr", revision: 2, head: "after", id: "change" });
  assert.equal(await check(1, "before"), "duplicate");
  await assert.rejects(sender.publish(old), { code: "stale" });
  assert.equal(await sender.receipt("pr", old.id), null);
  assert.equal(board.outstanding("pr", writer), undefined);
  const updated = await reviewed(2, "after");
  assert.equal(updated.kind, "merge_ready");
  await assert.rejects(client("reader").publish(updated), denied);
  await assert.rejects(client("other").publish(updated), denied);
  setAccess("sender", false);
  await assert.rejects(sender.publish(updated), denied);
  assert.deepEqual(writes(), []);
  setAccess("sender", true);
  await assert.rejects(sender.publish({ ...updated, head: "before" }), { code: "conflict" });
  db.prepare("INSERT INTO blocked VALUES (?)").run("pr");
  await assert.rejects(sender.publish(updated), { code: "refused" });
  assert.deepEqual(writes(), []);
  assert.deepEqual(board.outstanding("pr", writer), updated);
  db.prepare("DELETE FROM blocked WHERE item=?").run("pr");
  assert.equal((await sender.publish(updated)).kind, "accepted");
  assert.deepEqual(writes(), [{ id: updated.id, item: "pr", run: updated.run,
    revision: 2, head: "after", kind: "merge_ready" }]);
  assert.equal((await client("reader").read("pr")).publication.head, "after");
  await input.apply({ kind: "close", item: "pr", revision: 3, id: "close" });
  const card = await client("reader").read("pr");
  assert.equal(card.column, "closed");
  assert.equal(card.publication, undefined);
});

test("M14.4 loss of the HTTP acknowledgement after commit recovers the exact original receipt",
  t => recoverReceipt(t, false));
test("M14.4 a protected service recovers the exact receipt after response loss and writer transfer",
  t => recoverReceipt(t, true));

async function recoverReceipt(t, guarded) {
  const { listen, runStep, board, setAccess, writes, flows, save } = fixture(t, guarded);
  const first = await listen("interrupt");
  const old = guarded && await listen();
  await first.client("source").apply(issue("draft"));
  const editor = first.client("editor");
  const run = await editor.claim("draft", "operation");
  runStep(run)();
  assert.equal(await editor.finish("draft", run.id), "done");
  const write = board.take("draft", writer);
  const pending = flows.watermark();
  if (guarded) save(pending);
  const reply = await first.client("sender").publish(write);
  assert.deepEqual(reply, { kind: "unknown", item: "draft", id: write.id });
  assert.deepEqual(await first.exit, [null, "SIGKILL"]);
  assert.equal(writes().length, 1);
  assert.equal(writes()[0].id, write.id);
  const committed = flows.watermark();
  assert.ok(committed.revision > pending.revision);
  if (old) {
    save({ ...committed, generation: 2 });
    const stale = { code: "stale" };
    await assert.rejects(old.client("editor").claim("draft", "operation"), stale);
    await assert.rejects(old.client("sender").receipt("draft", write.id), stale);
    await assert.rejects(old.client("sender").publish(write), stale);
  }
  const restored = await listen();
  assert.notEqual(restored.pid, first.pid);
  assert.deepEqual(await restored.client("editor").claim("draft", "operation"), run);
  const sender = restored.client("sender");
  const receipt = await sender.receipt("draft", write.id);
  assert.deepEqual(receipt, { kind: "accepted", write });
  assert.deepEqual(await sender.publish(write), receipt);
  await assert.rejects(sender.publish({ ...write, attempt: 2 }), { code: "conflict" });
  await assert.rejects(restored.client("other").receipt("draft", write.id), denied);
  setAccess("sender", false);
  await assert.rejects(sender.receipt("draft", write.id), denied);
  await assert.rejects(restored.client("reader").receipt("draft", "absent"), denied);
  assert.deepEqual(writes(), [{ id: write.id, item: "draft", run: run.id, revision: 1, head: null, kind: "status" }]);
  t.diagnostic(JSON.stringify({ before: first.pid, after: restored.pid, signal: "SIGKILL", writes: writes().length,
    receipt: receipt.write.id, run: run.id }));
}

test("M14.1 even a no-work claim receipt has a durable position and requires live authority", async t => {
  const { listen, db, flows, save } = fixture(t, true);
  const { client } = await listen();
  const editor = client("editor");
  await client("source").apply(issue("hold", { approval: true }));
  const before = flows.watermark();
  assert.equal(await editor.claim("hold", "check"), null);
  const recorded = flows.watermark();
  assert.ok(recorded.revision > before.revision);
  assert.equal(await editor.claim("hold", "check"), null);
  assert.deepEqual(flows.watermark(), recorded);
  save({ ...recorded, revision: recorded.revision + 1 });
  await assert.rejects(editor.claim("hold", "check"), { code: "stale" });
  await assert.rejects(client("source").apply(comment("hold", 7)), { code: "stale" });
  assert.equal(db.prepare("SELECT count(*) AS n FROM jobs").get().n, 0);
});

test("M14.4 withdrawal during a local callback rolls back the job and publication", async t => {
  const { db, listen, flows, writes, runStep, board } = fixture(t, true);
  const { client } = await listen();
  const revoke = (await listen("revoke")).client;
  await client("source").apply(issue("withdraw"));
  const before = flows.watermark();
  await assert.rejects(revoke("editor").claim("withdraw", "work"), denied);
  assert.deepEqual(flows.watermark(), before);
  assert.equal(db.prepare("SELECT count(*) AS n FROM jobs").get().n, 0);
  const run = await client("editor").claim("withdraw", "work");
  runStep(run)();
  assert.equal(await client("editor").finish("withdraw", run.id), "done");
  const attempt = board.take("withdraw", writer);
  const pending = flows.watermark();
  await assert.rejects(revoke("sender").publish(attempt), denied);
  const rotate = (await listen("rotate")).client;
  await assert.rejects(rotate("sender").publish(attempt), denied);
  assert.deepEqual(flows.watermark(), pending);
  assert.deepEqual(writes(), []);
  assert.deepEqual(board.outstanding("withdraw", writer), attempt);
  assert.equal(await client("sender").receipt("withdraw", attempt.id), null);
  assert.deepEqual(await client("sender").publish(attempt), { kind: "accepted", write: attempt });
  assert.equal(writes().length, 1);
});

test("M14.1 a rejected host enqueue rolls back the workflow, claim receipt and job", async t => {
  const { db, listen, runStep, setAccess } = fixture(t);
  const { client } = await listen();
  const editor = client("editor");
  await client("source").apply(issue("blocked"));
  db.prepare("INSERT INTO blocked VALUES (?)").run("blocked");
  await assert.rejects(editor.claim("blocked", "lease-1"), { code: "refused" });
  assert.equal(db.prepare("SELECT count(*) AS n FROM jobs").get().n, 0);
  assert.equal((await editor.read("blocked")).column, "ready");
  db.prepare("DELETE FROM blocked WHERE item=?").run("blocked");
  const run = await editor.claim("blocked", "lease-1");
  setAccess("editor", false);
  await assert.rejects(editor.claim("blocked", "lease-1"), denied);
  setAccess("editor", true);
  assert.deepEqual(await editor.claim("blocked", "lease-1"), run);
  runStep(run)();
  assert.equal(await editor.finish("blocked", run.id), "done");
  assert.equal(db.prepare("SELECT count(*) AS n FROM jobs").get().n, 1);
});
