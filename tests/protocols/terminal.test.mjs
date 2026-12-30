import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { openTerminal } from "agentkernel-scheduler/terminal";

const actor = { actor: "reviewer", connection: "tablet", lease: 1, sizeVersion: 1, authorized: true,
  permissions: ["read", "start", "input", "release"] };
const first = { id: "i1", sequence: 1, choice: "coffee" };
const last = { id: "i2", sequence: 2, choice: "checkout" };

function setup(t, options = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "ak-terminal-"));
  const file = join(cwd, "desk.sqlite");
  const db = new DatabaseSync(file);
  const terminal = { scope: "shop", workspace: "registers", pane: "invoice", instance: "pty-a", generation: 1,
    sessionId: "terminal", taskId: "total", rootTaskId: "order", attemptId: "a", grant: "g" };
  const auth = { ...actor, terminal };
  const spec = { terminal, cwd, worker: fileURLToPath(new URL("./terminal-worker.mjs", import.meta.url)),
    input: { mode: "total" }, choices: ["coffee", "tea", "checkout"], timeoutMs: 15000, ...options };
  const open = (connection = db, extra = {}, current = () => auth) =>
    openTerminal(connection, { ...spec, ...extra }, current);
  const service = open();
  t.after(async () => {
    Object.assign(auth, actor, { terminal });
    await service.release().catch(() => {});
    db.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const log = () => existsSync(join(cwd, "seen.jsonl"))
    ? readFileSync(join(cwd, "seen.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  return { service, auth, open, terminal, log, file, db };
}

async function ready(service, count = 1) {
  for (let n = 0; n < 300; n++) {
    const history = service.history();
    if (history.entries.filter(r => r.kind === "progress").length >= count) return;
    await delay(20);
  }
  assert.fail("No matching PTY progress");
}

test("P07.U05 M16.2 an input replay and a detached view cannot add a second charge", async t => {
  const { service, auth, open, log, file } = setup(t);
  const finished = service.start();
  await ready(service);
  const view = service.attach();
  const start = view.history();
  assert.deepEqual(start.entries.map(row => row.value), [{ ready: true }]);
  assert.throws(() => view.send(last), { code: "gap" });
  assert.throws(() => view.send({ ...first, choice: "other" }), { code: "denied" });
  assert.equal(view.send(first), "queued");
  assert.equal(view.send(first), "duplicate");
  assert.throws(() => view.send({ ...first, choice: "tea" }), { code: "conflict" });
  assert.throws(() => view.send({ ...first, id: "another" }), { code: "conflict" });
  view.detach();
  assert.throws(() => view.send(last), { code: "closed" });
  await ready(service, 2);
  Object.assign(auth, { lease: 2, connection: "desktop" });
  const second = service.attach();
  assert.equal(second.send(first), "duplicate");
  assert.deepEqual(second.history(start.cursor).entries.map(entry => entry.kind), ["queued", "progress"]);
  assert.equal(second.send(last), "queued");
  const receipt = await finished;
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.transport, "terminal");
  assert.equal(receipt.exit.code, 0);
  assert.equal(log()[0].tty, true);
  assert.deepEqual(log()[0].binding, receipt.binding);
  assert.deepEqual(log().slice(1), [first, last]);
  assert.throws(() => second.send(last), { code: "closed" });
  await service.release();
  const db = new DatabaseSync(file);
  try {
    const archive = open(db);
    const replay = archive.history();
    assert.deepEqual(replay.entries.at(-1).value, { cents: 290 });
    assert.deepEqual(replay.entries.map(r => r.kind), ["progress", "queued", "progress", "queued", "result"]);
    assert.deepEqual(replay.receipt, receipt);
    await assert.rejects(archive.start(), { code: "conflict" });
    assert.equal(log().length, 3);
  } finally { db.close(); }
});

test("P19.U20 process, size and input lease fence previous viewers even on a reused pane", async t => {
  const { service, auth, terminal, open, log } = setup(t);
  const running = service.start();
  await ready(service);
  const old = service.attach();
  const cursor = old.history().cursor;
  auth.connection = "another";
  assert.throws(() => service.attach(), { code: "stale" });
  auth.lease++;
  const newer = service.attach();
  assert.throws(() => old.send(first), { code: "stale" });
  auth.sizeVersion++;
  assert.throws(() => newer.send(first), { code: "stale" });
  const active = service.attach();
  assert.throws(() => active.history(cursor), { code: "stale" });
  auth.authorized = false;
  assert.throws(() => active.send(first), { code: "denied" });
  auth.authorized = true;
  auth.terminal = { ...terminal, attemptId: "different" };
  assert.throws(() => active.send(first), { code: "denied" });
  auth.terminal = terminal;
  active.send({ ...last, id: "end", sequence: 1 });
  await running;
  assert.equal(log().length, 2);
  const next = { ...terminal, instance: "pty-b", generation: 2, grant: "g2", attemptId: "b" };
  const replacement = open(undefined, { terminal: next }, () => ({ ...actor, terminal: next }));
  const done = replacement.start();
  await ready(replacement);
  assert.throws(() => replacement.history(cursor), { code: "stale" });
  replacement.attach().send({ ...last, sequence: 1 });
  assert.equal((await done).status, "succeeded");
  assert.equal(log().length, 4);
});

test("P19.U20 reject gaps outside retained history and refuse a full workspace before launch", async t => {
  const { open, service, terminal, log } = setup(t, { retain: 2, capacity: 1 });
  const done = service.start();
  await ready(service);
  const other = { ...terminal, pane: "second", instance: "pty-b", grant: "g2", attemptId: "b" };
  const next = open(undefined, { terminal: other }, () => ({ ...actor, terminal: other }));
  await assert.rejects(next.start(), { code: "capacity" });
  const view = service.attach();
  const cursor = view.history().cursor;
  view.send(first);
  await ready(service, 1);
  view.send(last);
  await done;
  assert.throws(() => service.history(cursor), { code: "gap" });
  assert.equal(service.history().entries.length, 2);
  const finished = next.start();
  await ready(next);
  next.attach().send({ ...last, sequence: 1 });
  await finished;
  assert.equal(log().filter(r => r.tty).length, 2);
});

test("M16.2 echoed input cannot establish execution or a business result", async t => {
  const { service, log } = setup(t, { input: { mode: "echo" } });
  const done = service.start();
  await ready(service);
  service.attach().send(first);
  assert.equal((await done).status, "unknown");
  assert.deepEqual(log().slice(1), [first]);
  assert.equal(service.history().entries.some(row => row.kind === "result"), false);
});

test("P07.U05 refuse an uncommitted send, and release a running PTY without fabricating completion", async t => {
  const { service, db, log } = setup(t);
  const finished = service.start();
  await ready(service);
  const view = service.attach();
  db.exec("BEGIN IMMEDIATE");
  try { assert.throws(() => view.send(first), { code: "uncommitted" }); }
  finally { db.exec("ROLLBACK"); }
  await service.release();
  const receipt = await finished;
  assert.equal(receipt.status, "unknown");
  assert.equal(service.history().receipt.status, "unknown");
  assert.equal(log().length, 1);
});

test("M16.2 the installed CLI computes a checkout on a real terminal and checks its receipt", () => {
  const example = fileURLToPath(new URL("../../examples/terminal/checkout.mjs",
    import.meta.resolve("agentkernel-scheduler/terminal")));
  const stdout = execFileSync(process.execPath, [example, "tea", "coffee", "tea"], {
    encoding: "utf8", env: { PATH: "/usr/bin:/bin", NODE_NO_WARNINGS: "1" }, timeout: 12000,
  });
  assert.deepEqual(JSON.parse(stdout), { items: 3, cents: 590 });
});

test("M16.2 a withdrawal between reservation and launch blocks the worker", async t => {
  const { service, auth, log } = setup(t);
  const done = service.start();
  auth.authorized = false;
  const receipt = await done;
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.pid, null);
  assert.deepEqual(log(), []);
});
