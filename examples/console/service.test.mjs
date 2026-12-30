import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDesk } from "./service.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-desk-"));
  const handles = [];
  t.after(() => {
    for (const desk of handles) desk.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, "release.sqlite");
  return Object.assign(() => {
    const desk = openDesk(file);
    handles.push(desk);
    return desk;
  }, { file });
}

const task = (snapshot, id) => snapshot.tasks.find(item => item.id === id);
const command = (desk, id, action, key) => ({ id, action, key, revision: desk.read().revision });

test("M16.1 the CSV change stays blocked until both the review and actual checks finish", t => {
  const open = fixture(t);
  const desk = open();
  const first = desk.read();
  assert.deepEqual(open().read(), first);
  assert.equal(task(first, "implement").status, "succeeded");
  assert.equal(task(first, "review").status, "waiting");
  assert.match(task(first, "review").diff, /-  return String\(value.*\n\+  const text/);
  assert.equal(task(first, "verify").status, "ready");
  assert.deepEqual(task(first, "export").after, ["review", "verify"]);
  assert.throws(() => desk.act(command(desk, "export", "run", "early")), { code: "denied" });
  assert.deepEqual(desk.read(), first);
  desk.act(command(desk, "verify", "run", "checks"));
  assert.equal(task(desk.read(), "export").status, "blocked");
  desk.act(command(desk, "review", "approve", "vote"));
  assert.equal(task(desk.read(), "export").status, "ready");
  desk.act(command(desk, "export", "run", "ship"));
  const finished = desk.read();
  assert.ok(finished.tasks.every(item => item.status === "succeeded"));
  assert.match(task(finished, "export").detail, /0,"a""b",\r\n/);
  assert.deepEqual(open().read(), finished);
});

test("M16.3 two devices cannot answer one review twice or reuse its key after a restart", t => {
  const open = fixture(t);
  const a = open(), b = open();
  const vote = command(a, "review", "approve", "first");
  const reject = command(b, "review", "reject", "second");
  a.act(vote);
  const observed = b.read();
  assert.throws(() => b.act(reject), { code: "stale" });
  assert.throws(() => b.act({ ...vote, action: "reject" }), { code: "conflict" });
  a.close();
  open().act(vote);
  assert.deepEqual(b.read(), observed);
  assert.equal(task(observed, "review").status, "succeeded");
});

test("M16.5 a handoff invalidates old controls and a rejected review gets a fresh answer", t => {
  const open = fixture(t);
  const desk = open();
  const before = desk.read();
  const old = command(desk, "review", "approve", "old");
  desk.act(command(desk, "review", "handoff", "transfer"));
  const fresh = open();
  const reviewer = task(fresh.read(), "review").owner;
  assert.notEqual(reviewer, task(before, "review").owner);
  assert.throws(() => desk.act(old), { code: "stale" });
  fresh.act(command(fresh, "review", "reject", "return"));
  assert.equal(task(fresh.read(), "review").status, "failed");
  fresh.act(command(fresh, "review", "retry", "revise"));
  assert.equal(task(fresh.read(), "review").status, "waiting");
  assert.equal(task(fresh.read(), "review").owner, reviewer);
  fresh.act(command(fresh, "review", "approve", "accept"));
  assert.match(task(fresh.read(), "review").detail, new RegExp(reviewer));
  fresh.act(command(fresh, "verify", "cancel", "stop"));
  assert.equal(task(fresh.read(), "verify").status, "cancelled");
  assert.equal(task(fresh.read(), "export").status, "blocked");
  const restored = open().read();
  assert.deepEqual(restored, fresh.read());
  assert.ok(restored.history.length > 10);
  assert.deepEqual(restored.history.map(event => event.id),
    restored.history.map((_, index) => String(index + 1)));
});

test("A request cannot override the actor, force an unknown command or use an empty replay key", t => {
  const desk = fixture(t)();
  const vote = command(desk, "review", "approve", "key");
  const before = desk.read();
  for (const patch of [{ owner: "admin" }, { action: "delete" }, { id: "missing" },
    { key: "" }, { key: "bad\u0000key" }, { revision: "1" }, { action: ["approve"] }]) {
    assert.throws(() => desk.act({ ...vote, ...patch }));
    assert.deepEqual(desk.read(), before);
  }
});

test("M16.3 two actual writers racing on the same revision commit one vote", { timeout: 15000 }, async t => {
  const open = fixture(t);
  const desk = open();
  const revision = desk.read().revision;
  const workers = ["approve", "reject"].map(action => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", `
      import { once } from "node:events";
      const { openDesk } = await import(process.argv[1]);
      const desk = openDesk(process.argv[2]);
      const start = once(process, "message");
      process.send(desk.read().revision);
      const [command] = await start;
      try {
        desk.act(command);
        process.send("applied");
      } catch (error) {
        process.send(error.code);
      }
      desk.close();
      process.disconnect();
    `, new URL("./service.mjs", import.meta.url).href, open.file],
    { stdio: ["ignore", "ignore", "inherit", "ipc"], timeout: 10000 });
    const exit = once(child, "exit");
    const receive = () => Promise.race([once(child, "message").then(([value]) => value), exit]);
    return { action, child, ready: receive(), receive, exit };
  });
  t.after(() => workers.forEach(({ child }) => {
    if (child.exitCode === null && !child.signalCode) child.kill();
  }));
  assert.deepEqual(await Promise.all(workers.map(w => w.ready)), [revision, revision]);
  const replies = workers.map(w => w.receive());
  for (const { child, action } of workers) child.send({ id: "review", revision, action, key: action });
  const results = await Promise.all(replies);
  assert.deepEqual(await Promise.all(workers.map(w => w.exit)), [[0, null], [0, null]]);
  assert.deepEqual([...results].sort(), ["applied", "stale"]);
  const final = open().read();
  assert.equal(task(final, "review").status, results[0] === "applied" ? "succeeded" : "failed");
  assert.equal(final.history.filter(row => row.text.endsWith("returned a decision.")).length, 1);
});
