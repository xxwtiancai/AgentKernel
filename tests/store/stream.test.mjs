import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openStore, openStream } from "agentkernel-scheduler/sqlite";

const dense = {
  scope: "editor", source: "remote", partition: "replies",
  run: "r1", recipient: "reviewer", generation: 1, protocol: "dense",
};
const sparse = { ...dense, source: "coalesced", protocol: "sparse" };
const opaque = { ...dense, source: "pages", protocol: "opaque" };
const auth = (stream, page) => ({
  authorized: true, principal: "@host", stream, ...(page && { proof: { stream, page } }),
});
const item = (sequence, id = "m-" + sequence, value = { input: id }) => ({ sequence, id, value });
const packet = (...parts) => ({ kind: "item", ...item(...parts) });

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "stream-"));
  const file = join(dir, "host.sqlite");
  const connections = [];
  function connect() {
    const db = new DatabaseSync(file);
    connections.push(db);
    return db;
  }
  t.after(() => {
    for (const db of connections) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const db = connect();
  db.exec("CREATE TABLE received (id TEXT NOT NULL, body TEXT NOT NULL) STRICT");
  const observer = connect();
  const persist = row => {
    db.prepare("INSERT INTO received VALUES (?, ?)").run(row.id, JSON.stringify(row.value));
    return true;
  };
  const ids = () => observer.prepare("SELECT id FROM received ORDER BY rowid").all().map(row => row.id);
  return { db, connect, ids, persist };
}

test("F09 dense delivery stops at a missing commit, then drains the original keys once", t => {
  const { db, connect, ids, persist } = fixture(t);
  const stream = openStream(db, dense);
  const a = auth(dense);
  assert.equal(stream.commit(packet(1), a, persist).position, 1);
  assert.equal(stream.commit(packet(3), a, persist).outcome, "buffered");
  assert.equal(stream.commit(packet(3), a, persist).outcome, "duplicate");
  assert.throws(() => stream.commit(packet(3, "other"), a, persist), { code: "conflict" });
  assert.throws(() => stream.commit(packet(3, "m-3", { input: "changed" }), a, persist), { code: "conflict" });
  assert.throws(() => stream.commit(packet(2, "m-3"), a, persist), { code: "conflict" });
  assert.throws(() => stream.commit(packet(2), a, row => {
    persist(row);
    if (row.sequence === 3) throw new Error("failed write");
    return true;
  }), /failed write/);
  const peer = openStream(connect(), dense);
  assert.equal(peer.read(a), 1);
  assert.deepEqual(ids(), ["m-1"]);
  assert.deepEqual(stream.commit(packet(2), a, persist), { outcome: "applied", position: 3, applied: 2 });
  assert.equal(peer.commit(packet(2), a, () => assert.fail("duplicate callback")).outcome, "duplicate");
  assert.equal(peer.read(a), 3);
  assert.deepEqual(ids(), ["m-1", "m-2", "m-3"]);
});

test("M07.5 the cursor and domain change share the caller's outer commit", t => {
  const { db, connect } = fixture(t);
  const store = openStore(db, dense.scope);
  const reader = connect();
  const other = openStore(reader, dense.scope);
  const writer = openStream(db, dense);
  const peer = openStream(reader, dense);
  const facts = { mode: "L2", namespace: dense.source, principal: "owner", instance: "owner",
    authorized: true, policy: "v1", generation: 1, capacity: 1, nowMs: 1, targets: {} };
  const apply = row => store.apply({ schema: 2, scope: dense.scope, actor: "owner", id: row.id,
    fact: { kind: "submit", task: row.id, lane: "one", to: dense.recipient,
      input: row.value.input, after: [] } }, facts).outcome === "applied";
  const a = auth(dense);
  for (const end of ["ROLLBACK", "COMMIT"]) {
    db.exec("BEGIN IMMEDIATE");
    assert.equal(writer.commit(packet(1), a, apply).outcome, "applied");
    assert.throws(() => writer.read(a), /commit/i);
    assert.equal(peer.read(a), 0);
    assert.equal(other.read().graph.tasks.length, 0);
    db.exec(end);
  }
  assert.equal(peer.read(a), 1);
  assert.equal(other.read().graph.tasks[0].input, "m-1");
  store.close();
  other.close();
});

test("F09 a sparse advance needs the exact authoritative page or the matching replacement", t => {
  const { db, ids, persist } = fixture(t);
  const stream = openStream(db, sparse);
  const a = auth(sparse);
  assert.equal(stream.commit(packet(3), a, persist).outcome, "rescan");
  const page = { kind: "page", after: 0, next: 4, items: [item(2), item(3)] };
  assert.equal(stream.commit(page, a, persist).outcome, "rescan");
  assert.throws(() => stream.commit(page, auth(sparse, { ...page, items: [item(2)] }), persist), { code: "denied" });
  assert.throws(() => stream.commit(page, { ...a, proof: { stream: dense, page } }, persist), { code: "denied" });
  assert.deepEqual(ids(), []);
  assert.equal(stream.read(a), 0);
  assert.equal(stream.commit(page, auth(sparse, page), persist).position, 4);
  assert.equal(stream.commit(page, auth(sparse, page), persist).outcome, "duplicate");
  assert.equal(stream.commit(packet(1), a, persist).outcome, "stale");
  const replacement = { kind: "replacement", after: 4, item: item(7, "progress"), replaces: [5, 6] };
  for (const replaces of [[5], [6, 5], [5, 7], [4, 5, 6]]) {
    const bad = { ...replacement, replaces };
    assert.throws(() => stream.commit(bad, auth(sparse, bad), persist));
  }
  assert.equal(stream.commit(replacement, auth(sparse, replacement), persist).position, 7);
  const stale = { kind: "page", after: 4, next: 10, items: [item(10)] };
  assert.equal(stream.commit(stale, auth(sparse, stale), persist).outcome, "stale");
  assert.deepEqual(ids(), ["m-2", "m-3", "progress"]);
  assert.equal(stream.read(a), 7);
});

test("F09 opaque pages advance serially, roll back as a unit and deduplicate overlapping pages", t => {
  const { db, ids, persist, connect } = fixture(t);
  const stream = openStream(db, opaque);
  const one = { id: "A", value: "原文" }, two = { id: "B", value: "原文" };
  const page = { kind: "cursor", after: null, next: "cursor/1", items: [one] };
  const second = { kind: "cursor", after: "cursor/1", next: "cursor/2", items: [one, two] };
  const send = (data, fn = persist) => stream.commit(data, auth(opaque, data), fn);
  assert.equal(send(second).outcome, "rescan");
  assert.equal(send(page).position, "cursor/1");
  assert.throws(() => send(second, row => { persist(row); return false; }));
  assert.equal(openStream(connect(), opaque).read(auth(opaque)), "cursor/1");
  assert.deepEqual(ids(), ["A"]);
  assert.equal(send(second).applied, 1);
  assert.equal(send(page).outcome, "duplicate");
  assert.throws(() => send({ ...second, items: [one] }), { code: "conflict" });
  assert.throws(() => send({ kind: "cursor", after: "cursor/2", next: "cursor/1", items: [] }));
  assert.deepEqual(ids(), ["A", "B"]);
});

test("F02 stale, cross-run and revoked inputs never expose a cursor or repeat a receiver write", t => {
  const { db, ids, persist } = fixture(t);
  const stream = openStream(db, dense);
  const a = auth(dense);
  stream.commit(packet(1), a, persist);
  for (const key of ["source", "partition", "run", "recipient", "scope", "protocol", "generation"]) {
    const wrong = auth({ ...dense, [key]: key === "generation" ? 2 : "another" });
    assert.throws(() => stream.commit(packet(1), wrong, persist), { code: "denied" });
    assert.throws(() => stream.read(wrong), { code: "denied" });
  }
  assert.throws(() => stream.commit(packet(1), { ...a, authorized: false }, persist), { code: "denied" });
  assert.throws(() => stream.commit(packet(2), a, async () => true));
  assert.throws(() => stream.commit(packet(2), a, () => Promise.resolve(true)));
  assert.throws(() => stream.commit({ ...packet(2), proof: true }, a, persist));
  assert.throws(() => stream.commit(packet(0), a, persist));
  assert.equal(stream.read(a), 1);
  const partition = { ...dense, partition: "other" };
  assert.equal(openStream(db, partition).commit(packet(1), auth(partition), persist).position, 1);
  const newer = { ...dense, generation: 2 };
  assert.equal(openStream(db, newer).commit(packet(1), auth(newer), persist).position, 1);
  assert.throws(() => stream.read(a), { code: "stale" });
  assert.throws(() => stream.commit(packet(2), a, persist), { code: "stale" });
  assert.deepEqual(ids(), ["m-1", "m-1", "m-1"]);
});

test("M07.5 a restored database behind the independent host position stays frozen", t => {
  const { db, ids, persist } = fixture(t);
  const stream = openStream(db, dense);
  const a = auth(dense);
  const newer = { ...a, expected: 2 };
  assert.equal(stream.commit(packet(1), a, persist).position, 1);
  assert.throws(() => stream.commit(packet(2), newer, persist), { code: "stale" });
  assert.throws(() => stream.read(newer), { code: "stale" });
  assert.deepEqual(ids(), ["m-1"]);
  const current = { ...a, expected: 1 };
  assert.equal(stream.commit(packet(2), current, persist).position, 2);
  assert.equal(stream.read(newer), 2);
  assert.deepEqual(ids(), ["m-1", "m-2"]);
});

test("F09 authority never turns a skipped dense item into a valid sparse page", t => {
  const { db, ids, persist } = fixture(t);
  const stream = openStream(db, dense);
  const bad = { kind: "page", after: 0, next: 10, items: [item(10)] };
  assert.throws(() => stream.commit(bad, auth(dense, bad), persist));
  assert.equal(stream.read(auth(dense)), 0);
  assert.deepEqual(ids(), []);
});

test("F09 reentry on the same stream cannot strand the next item behind a provisional cursor", t => {
  const { db, ids, persist } = fixture(t);
  const outer = openStream(db, dense);
  const nested = openStream(db, dense);
  const a = auth(dense);
  assert.throws(() => outer.commit(packet(1), a, row => {
    persist(row);
    nested.commit(packet(2), a, persist);
    return true;
  }), { code: "conflict" });
  assert.equal(outer.read(a), 0);
  assert.deepEqual(ids(), []);
  assert.equal(outer.commit(packet(1), a, persist).position, 1);
  assert.equal(nested.commit(packet(2), a, persist).position, 2);
});
