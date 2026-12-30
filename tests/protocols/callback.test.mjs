import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { fork } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { canonical } from "agentkernel-scheduler/v2";
import { openCallbacks, openCallbackReceiver } from "agentkernel-scheduler/callback";

const ref = { requestId: "calculate-4", contextId: "shop", executionId: "shipment", messageId: "item-7" };
const message = { ...ref, payload: { units: 3, price: 11 } };
const digest = payload => createHash("sha256").update(canonical(payload)).digest("hex");
const binding = { scope: "orders", principal: "customer", instance: "host-A", generation: 1 };
const target = { ...binding, endpoint: "http://127.0.0.1:1/credit" };
const frame = { version: 1, kind: "deliver", binding: target, ref, digest: digest(message.payload), payload: message.payload };
const authority = { ...target, authorized: true, action: "deliver", ref };
const timeout = { timeout: 20000 };

function database(t, path = ":memory:") {
  const db = new DatabaseSync(path);
  t.after(() => { if (db.isOpen) db.close(); });
  return db;
}

function log(db) {
  return db.prepare("SELECT id, amount FROM postings ORDER BY rowid").all().map(row => [row.id, row.amount]);
}

test("M10.4 a receipt requires the authorized endpoint and all four original identifiers", t => {
  const db = database(t);
  db.exec("CREATE TABLE postings(id TEXT, amount INTEGER) STRICT");
  const apply = m => {
    const amount = m.payload.units * m.payload.price;
    db.prepare("INSERT INTO postings VALUES (?,?)").run(m.requestId, amount);
    return { amount };
  };
  const endpoint = openCallbackReceiver(db, target, apply);
  const handle = (data, actor = authority) => endpoint.handle(data, actor);
  for (const field of Object.keys(ref)) {
    assert.throws(() => handle({ ...frame, ref: { ...ref, [field]: "other" } }), { code: "denied" });
  }
  for (const field of Object.keys(target)) {
    assert.throws(() => handle(frame, { ...authority, [field]: field === "generation" ? 2 : "other" }), { code: "denied" });
  }
  assert.throws(() => handle(frame, { ...authority, authorized: false }), { code: "denied" });
  assert.throws(() => handle({ ...frame, authorized: true }), { code: "invalid" });
  assert.throws(() => handle({ ...frame, version: 2 }), { code: "unsupported" });
  assert.throws(() => handle({ ...frame, payload: { units: 30, price: 11 } }), { code: "invalid" });
  assert.throws(() => handle({ kind: "discover", versions: [3, 2] },
    { ...authority, action: "discover" }), { code: "unsupported" });
  assert.deepEqual(log(db), []);
  const applied = handle(frame);
  assert.equal(applied.kind, "accepted");
  assert.deepEqual(applied.result, { amount: 33 });
  assert.deepEqual(handle({ ...frame, payload: { price: 11, units: 3 } }), applied);
  const other = { units: 2, price: 19 };
  assert.throws(() => handle({ ...frame, payload: other, digest: digest(other) }), { code: "conflict" });
  for (const field of Object.keys(ref)) {
    const changed = { ...ref, [field]: "replacement" };
    assert.throws(() => handle({ ...frame, ref: changed }, { ...authority, ref: changed }), { code: "conflict" });
  }
  const current = { ...target, generation: 2 };
  const replacement = openCallbackReceiver(db, current, apply);
  assert.throws(() => handle(frame), { code: "stale" });
  assert.throws(() => replacement.handle({ ...frame, binding: current },
    { ...authority, generation: 2 }), { code: "stale" });
  assert.throws(() => openCallbackReceiver(db, target, apply), { code: "stale" });
  assert.deepEqual(log(db), [[ref.requestId, 33]]);
});

test("M10.4 callbacks that fail or return a promise leave no committed work", t => {
  const db = database(t);
  db.exec("CREATE TABLE postings(id TEXT, amount INTEGER) STRICT");
  const effect = () => db.prepare("INSERT INTO postings VALUES (?,?)").run(ref.requestId, 33);
  const api = apply => openCallbackReceiver(db, target, apply).handle(frame, authority);
  assert.throws(() => api(() => { effect(); throw new Error("abort"); }), /abort/);
  assert.throws(() => api(() => { effect(); return Promise.resolve(1); }));
  assert.deepEqual(log(db), []);
  db.exec("BEGIN IMMEDIATE");
  try {
    assert.throws(() => api(() => { effect(); return 33; }), { code: "uncommitted" });
  } finally {
    db.exec("ROLLBACK");
  }
  assert.equal(api(() => { effect(); return 33; }).result, 33);
  assert.deepEqual(log(db), [[ref.requestId, 33]]);
});

for (const trial of ["control", "crossed", "lost-1", "lost-2", "lost-3"]) {
  test("M10.4 " + trial + " query the committed callback without a second execution", timeout, async t => {
    const dir = mkdtempSync(join(tmpdir(), "ak-callback-"));
    const token = randomUUID();
    const path = join(dir, "service.sqlite");
    const local = join(dir, "sender.sqlite");
    const journal = join(dir, "requests.jsonl");
    const children = [];
    t.after(async () => {
      for (const { child, exit } of children) {
        if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
        await exit;
      }
      rmSync(dir, { recursive: true, force: true });
    });
    async function serve(port, loseAck) {
      const child = fork(new URL("./callback-receiver.mjs", import.meta.url), [], {
        execArgv: [], env: { GITHUB_ACTIONS: process.env.GITHUB_ACTIONS }, timeout: 15000,
      });
      const exit = once(child, "exit");
      children.push({ child, exit });
      const ready = once(child, "message");
      child.send({ token, port, path, journal, ref, binding, loseAck, crossed: trial === "crossed" });
      const [result] = await Promise.race([ready, exit]);
      assert.match(result.endpoint, /^http:\/\/127\.0\.0\.1:[1-9]\d*\/credit$/);
      return { child, exit, endpoint: result.endpoint };
    }
    const lost = trial.startsWith("lost-");
    const { child, exit, endpoint } = await serve(0, lost);
    let allowed = true;
    const options = { ...binding, endpoint, timeoutMs: 4000,
      access: () => ({ authorized: allowed, authorization: "Bearer " + token }) };
    const db = database(t, local);
    const client = openCallbacks(db, options);
    assert.deepEqual(await client.discover(), { version: 1 });
    const sent = once(child, "message");
    const request = client.deliver(message);
    if (lost) {
      const [signal] = await Promise.race([sent, exit, request.then(() => ["early-response"])]);
      assert.deepEqual(signal, { committed: true, pid: child.pid });
      const external = database(t, path);
      assert.deepEqual(log(external), [[ref.requestId, 33]]);
      external.close();
      assert.ok(child.kill("SIGKILL"));
      assert.deepEqual(await exit, [null, "SIGKILL"]);
    }
    if (trial === "crossed") await assert.rejects(request, { code: "conflict" });
    const first = trial === "crossed" ? client.read(ref.requestId) : await request;
    assert.equal(first.kind, trial === "control" ? "accepted" : "unknown");
    db.close();
    if (lost) {
      const restarted = await serve(Number(new URL(endpoint).port), false);
      assert.notEqual(restarted.child.pid, child.pid);
      assert.equal(restarted.endpoint, endpoint);
    }
    const resumed = openCallbacks(database(t, local), options);
    assert.deepEqual(resumed.read(ref.requestId), first);
    assert.deepEqual(await resumed.deliver(message), first);
    await assert.rejects(resumed.deliver({ ...message, executionId: "other" }), { code: "conflict" });
    allowed = false;
    await assert.rejects(resumed.query(ref.requestId), { code: "denied" });
    assert.throws(() => resumed.read(ref.requestId), { code: "denied" });
    allowed = true;
    const result = await resumed.query(ref.requestId);
    assert.deepEqual(result, { kind: "accepted", version: 1, ...ref, binding: { ...binding, endpoint }, digest: digest(message.payload),
      result: { amount: 33, currency: "points" } });
    assert.deepEqual(await resumed.deliver(message), result);
    assert.deepEqual(log(database(t, path)), [[ref.requestId, 33]]);
    const rows = readFileSync(journal, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
    assert.equal(rows.filter(item => item.action === "deliver").length, 1);
    assert.ok(rows.some(item => item.action === "query" && item.ack === "accepted"));
    assert.ok(rows.filter(item => item.action !== "discover").every(item => canonical(item.ref) === canonical(ref)));
    t.diagnostic(JSON.stringify({ trial, actions: rows.map(item => item.action), receipt: result, pid: child.pid }));
  });
}
