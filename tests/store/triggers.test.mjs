import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openFlows, openTriggers, transaction } from "agentkernel-scheduler/sqlite";

const signal = { id: "answer", version: "v1", source: "reviewer", kind: "signal", wait: "run/phase/2/item/3" };
const event = { kind: signal.kind, source: signal.source, id: "response", payload: { approved: true } };
const interval = { id: "sync", version: "v1", kind: "interval", firstAtMs: 100, everyMs: 10, missed: "all" };
const child = new URL("./triggers-child.mjs", import.meta.url);
const persist = db => input => {
  assert.ok(db.isTransaction);
  db.prepare("INSERT INTO outbox VALUES (?,?)").run(input.key, JSON.stringify(input));
  return true;
};

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-trigger-"));
  const path = join(dir, "clock.sqlite");
  const connections = [];
  let nowMs = 0;
  t.after(() => {
    for (const db of connections) if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const open = (scope = "team", minimumWatermark, file = path) => {
    const db = new DatabaseSync(file);
    connections.push(db);
    db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS outbox(k TEXT, data TEXT) STRICT");
    const now = () => {
      assert.equal(db.isTransaction, true);
      return nowMs;
    };
    const store = openTriggers(db, scope, { now, minimumWatermark });
    return { db, ...store, take: id => store.claim(id, persist(db)),
      effects: () => db.prepare("SELECT data FROM outbox ORDER BY rowid").all().map(row => JSON.parse(row.data)) };
  };
  return { open, dir, path, setTime(value) { nowMs = value; } };
}

test("M13.2 early signals commit with the matching checkpoint, only once after reopening", t => {
  const { open } = setup(t);
  const a = open();
  a.define(signal);
  assert.equal(a.deliver(signal.id, event), "queued");
  assert.equal(a.deliver(signal.id, event), "duplicate");
  assert.throws(() => a.deliver(signal.id, { ...event, payload: null }));
  assert.throws(() => a.deliver(signal.id, { ...event, source: "other" }));
  assert.throws(() => a.deliver(signal.id, { ...event, kind: "webhook" }));
  assert.equal(a.claim(signal.id, e => {
    persist(a.db)(e);
    return false;
  }), undefined);
  assert.equal(a.read(signal.id).pending, 1);
  assert.deepEqual(a.effects(), []);
  assert.throws(() => a.claim(signal.id, async () => true), TypeError);
  assert.throws(() => transaction(a.db, () => {
    assert.equal(a.take(signal.id).sequence, 1);
    throw new Error("Failed outer checkpoint");
  }), /outer checkpoint/);
  a.db.close();
  const b = open();
  assert.deepEqual(b.effects(), []);
  const occurrence = b.take(signal.id);
  assert.deepEqual(occurrence.session, { mode: "signal", wait: signal.wait });
  assert.deepEqual(occurrence.input, event);
  assert.deepEqual(b.effects(), [occurrence]);
  assert.equal(b.deliver(signal.id, event), "duplicate");
  assert.equal(b.take(signal.id), undefined);
  assert.equal(b.read(signal.id).pending, 0);
});

test("M13.3 distinct trigger bindings and source deliveries retain their own identity", t => {
  const { open } = setup(t);
  const a = open();
  for (const kind of ["manual", "webhook", "issue", "pull_request", "comment", "chat"]) {
    const def = { id: kind, kind, source: "project", version: "head" };
    const delivery = { id: "external", kind, source: def.source, payload: { revision: "commit" } };
    for (const id of [kind, kind + "-copy"]) {
      a.define({ ...def, id });
      assert.equal(a.deliver(id, delivery), "queued");
      assert.equal(a.deliver(id, delivery), "duplicate");
      assert.equal(a.take(id).session.mode, "new");
      assert.equal(a.take(id), undefined);
    }
  }
  assert.equal(new Set(a.effects().map(o => o.key)).size, 12);
  assert.throws(() => a.define({ ...signal, kind: "approval" }));
  assert.throws(() => a.define({ ...interval, everyMs: 0 }));
  assert.throws(() => a.define({ ...interval, missed: "sometimes" }));
  assert.throws(() => a.define({ ...interval, missed: "skip" }));
});

test("M13.3 one PR event and one installed workflow start share the host transaction", t => {
  const { open } = setup(t);
  const q = open();
  const flows = openFlows(q.db, "team");
  flows.define({ id: "review", initial: "read", version: "v1", inputFields: { commit: "string" },
    states: { read: { id: "read", worker: "editor", on: { ready: { terminal: "done" } } } } });
  const definition = { id: "on-pr", kind: "pull_request", source: "repo", version: "v1" };
  const delivery = { id: "head/1", source: "repo", kind: "pull_request", payload: { commit: "v7" } };
  q.define(definition);
  q.deliver("on-pr", delivery);
  const record = event => flows.start({ id: event.key, workflow: "review", version: event.version,
    input: event.input.payload }) === "applied";
  let key;
  assert.throws(() => transaction(q.db, () => {
    key = q.claim("on-pr", record).key;
    assert.equal(flows.read(key).pending.length, 1);
    throw new Error("Reject checkpoint");
  }), /Reject checkpoint/);
  assert.throws(() => flows.read(key));
  assert.equal(q.claim("on-pr", record).key, key);
  q.db.close();
  const after = open();
  assert.deepEqual(openFlows(after.db, "team").read(key).input, delivery.payload);
  assert.equal(after.deliver("on-pr", delivery), "duplicate");
  assert.equal(after.claim("on-pr", () => assert.fail("Repeated workflow start")), undefined);
});

test("TC09 the quiet period coalesces distinct pending payloads and ignores redelivery", t => {
  const { open, setTime } = setup(t);
  const store = open();
  store.define({ id: "build", version: "v1", kind: "webhook", source: "repo", quietMs: 10 });
  const first = { kind: "webhook", source: "repo", id: "e1", payload: "old" };
  assert.equal(store.deliver("build", first), "queued");
  setTime(9);
  assert.equal(store.deliver("build", { ...first, id: "e2", payload: "new" }), "queued");
  setTime(11);
  assert.equal(store.deliver("build", first), "duplicate");
  assert.equal(store.take("build"), undefined);
  assert.equal(store.read("build").skipped, 1);
  setTime(19);
  assert.equal(store.take("build").input.payload, "new");
  assert.equal(store.effects().length, 1);
  assert.equal(store.deliver("build", first), "duplicate");
  store.deliver("build", { ...first, id: "e3" });
  setTime(35);
  store.deliver("build", { ...first, id: "e4" });
  store.deliver("build", { ...first, id: "e5" });
  assert.equal(store.take("build").input.id, "e3");
  setTime(45);
  assert.equal(store.take("build").input.id, "e5");
  assert.equal(store.read("build").skipped, 2);
});

test("F16 interval policies survive downtime and clock reversal, with stable occurrence numbers", t => {
  const { open, setTime } = setup(t);
  const store = open();
  store.define(interval);
  store.define({ ...interval, id: "one", missed: "latest" });
  store.define({ ...interval, id: "strict", missed: "skip", graceMs: 2 });
  setTime(127);
  assert.equal(store.take("sync").dueMs, 100);
  assert.equal(store.take("one").sequence, 3);
  assert.equal(store.read("one").skipped, 2);
  assert.equal(store.take("strict"), undefined);
  assert.equal(store.read("strict").skipped, 3);
  store.db.close();
  const live = open();
  setTime(90);
  assert.equal(live.take("one"), undefined);
  assert.equal(live.take("sync"), undefined);
  setTime(127);
  assert.equal(live.take("sync").dueMs, 110);
  assert.equal(live.take("sync").dueMs, 120);
  assert.equal(live.take("sync"), undefined);
  setTime(132);
  const due = live.take("strict");
  assert.deepEqual([due.sequence, due.dueMs], [4, 130]);
  assert.equal(live.read("strict").nextAtMs, 140);
  assert.equal(live.take("strict"), undefined);
  assert.equal(new Set(live.effects().map(o => o.key)).size, 5);
});

test("HP11 a heartbeat resumes the registered instance, a new schedule cannot inherit it", t => {
  const { open, setTime } = setup(t);
  const a = open();
  const pulse = { ...interval, kind: "heartbeat", session: "existing", instance: "host:7" };
  const active = a.define(pulse);
  assert.deepEqual(a.define(pulse), active);
  assert.throws(() => a.define({ ...pulse, instance: "host:8" }));
  assert.throws(() => a.define({ ...pulse, version: "changed" }));
  const paused = a.setMode("sync", active.revision, "paused");
  setTime(100);
  assert.equal(open().take("sync"), undefined);
  assert.throws(() => a.setMode("sync", active.revision, "active"));
  a.setMode("sync", paused.revision, "active");
  const item = a.take("sync");
  assert.deepEqual(item.session, { mode: "resume", id: pulse.session, instance: pulse.instance });
  a.setMode("sync", a.read("sync").revision, "disabled");
  setTime(200);
  assert.equal(a.take("sync"), undefined);
  assert.deepEqual(a.effects(), [item]);
  a.define({ id: "once", version: "v1", kind: "once", atMs: 200 });
  assert.deepEqual(a.take("once").session, { mode: "new" });
  assert.equal(a.read("once").nextAtMs, null);
  assert.equal(open().take("once"), undefined);
});

test("Disabling a paused source retires queued events and leaves committed events intact", t => {
  const { open } = setup(t);
  const store = open();
  const first = store.define(signal);
  store.deliver(signal.id, event);
  const issued = store.take(signal.id);
  const paused = store.setMode(signal.id, first.revision, "paused");
  assert.deepEqual(store.setMode(signal.id, first.revision, "paused"), paused);
  const next = { ...event, id: "another" };
  assert.equal(store.deliver(signal.id, next), "queued");
  assert.equal(store.take(signal.id), undefined);
  const disabled = store.setMode(signal.id, paused.revision, "disabled");
  assert.deepEqual([disabled.pending, disabled.skipped], [0, 1]);
  assert.throws(() => store.setMode(signal.id, disabled.revision, "active"));
  const restored = open();
  assert.equal(restored.deliver(signal.id, event), "duplicate");
  assert.equal(restored.deliver(signal.id, { ...event, id: "new" }), "disabled");
  assert.equal(restored.take(signal.id), undefined);
  assert.deepEqual(restored.effects(), [issued]);
});

test("F16 daily and weekday schedules skip gaps and issue only the first repeated local minute", t => {
  const { open, setTime } = setup(t);
  const clock = open();
  const daily = { id: "fall", kind: "calendar", version: "v1", timeZone: "America/New_York",
    fromMs: Date.parse("2026-11-01T00:00:00Z"), hour: 1, minute: 30, missed: "all" };
  const first = Date.parse("2026-11-01T05:30:00Z");
  assert.equal(clock.define(daily).nextAtMs, first);
  assert.equal(clock.define({ ...daily, id: "spring", hour: 2, fromMs: Date.parse("2026-03-08T00:00:00Z") })
    .nextAtMs, Date.parse("2026-03-09T06:30:00Z"));
  assert.equal(clock.define({ ...daily, id: "monday", weekdays: [1], timeZone: "Asia/Kathmandu" })
    .nextAtMs, Date.parse("2026-11-01T19:45:00Z"));
  assert.throws(() => clock.define({ ...daily, id: "invalid", weekdays: [] }));
  assert.throws(() => clock.define({ ...daily, id: "invalid", timeZone: "Not/AZone" }));
  setTime(first);
  assert.equal(clock.take("fall").dueMs, first);
  const restarted = open();
  setTime(Date.parse("2026-11-01T06:30:00Z"));
  assert.equal(restarted.take("fall"), undefined);
  assert.equal(restarted.read("fall").nextAtMs, Date.parse("2026-11-02T06:30:00Z"));
  setTime(Date.parse("2026-11-02T06:30:00Z"));
  assert.equal(restarted.take("fall").sequence, 2);
});

test("F16 a restored database behind the independently recorded watermark cannot issue again", t => {
  const { open, path, dir, setTime } = setup(t);
  const a = open();
  a.define(interval);
  const backup = join(dir, "prior.sqlite");
  copyFileSync(path, backup);
  setTime(100);
  a.take("sync");
  const floor = a.watermark();
  assert.throws(() => open("team", () => floor, backup), { code: "stale" });
  const clean = open("team", () => floor);
  assert.equal(clean.take("sync"), undefined);
  assert.equal(clean.effects().length, 1);
});

test("M13.2 competing processes cannot consume the same early signal after a writer is killed", async t => {
  const { open, path, dir } = setup(t);
  const q = open();
  q.define(signal);
  q.deliver("answer", event);
  const file = join(dir, "receipt");
  const crash = spawnSync(process.execPath, [fileURLToPath(child), "crash", path, file], { timeout: 5000 });
  assert.equal(crash.signal, "SIGKILL", crash.stderr.toString());
  assert.equal(q.read("answer").pending, 1);
  assert.deepEqual(q.effects(), []);
  const writers = [1, 2].map(() => fork(child, ["race", path, file], { timeout: 10000 }));
  t.after(() => { for (const writer of writers) if (writer.exitCode === null) writer.kill(); });
  const exits = writers.map(writer => once(writer, "exit"));
  const ready = writers.map((writer, i) => Promise.race([
    once(writer, "message").then(([n]) => n),
    exits[i].then(() => { throw new Error("Writer exited before barrier"); }),
  ]));
  assert.deepEqual(await Promise.all(ready), [1, 1]);
  writers.forEach(writer => writer.send("claim"));
  assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
  assert.equal(q.effects().length, 1);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), q.effects()[0]);
});

test("F16 a guarded trigger retains its trust boundary on backup and takeover", t => {
  const { open, dir, path } = setup(t);
  const initial = open();
  let floor = initial.watermark();
  const writer = open("team", () => floor);
  writer.define(signal);
  writer.deliver(signal.id, event);
  const backup = join(dir, "guarded.sqlite");
  copyFileSync(path, backup);
  assert.throws(() => initial.take(signal.id), { code: "stale" });
  assert.throws(() => open("team", undefined, backup), { code: "stale" });
  assert.ok(writer.take(signal.id));
  floor = writer.watermark();
  assert.throws(() => open("team", () => floor, backup), { code: "stale" });
  assert.throws(() => open(), { code: "stale" });
  assert.equal(open("team", () => floor).take(signal.id), undefined);
});
