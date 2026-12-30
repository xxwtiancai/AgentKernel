import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openHandover, transaction } from "agentkernel-scheduler/sqlite";

const source = { target: { environmentId: "office", instance: "work-1", pairGeneration: 1 },
  session: "original", connectionGeneration: 1 };
const destination = { target: { environmentId: "cloud", instance: "work-2", pairGeneration: 4 },
  session: "resumed", connectionGeneration: 2 };
const origin = { remoteTask: "native-7", operation: { scope: "team", project: "repo", principal: "alice",
  provider: "editor", session: source.session, target: source.target, task: "patch", attempt: "try-2",
  requestId: "order-7", inputDigest: "3".repeat(64) } };
const move = { id: "handoff", epoch: 1, source, destination };
const facts = actor => ({ actor, origin, authorized: true, authoritative: true, move,
  sourceFenced: true, workspaceRead: true, subscriptionConfirmed: true });
const first = { id: "q", value: { question: "Review change 36?" } };
const second = { id: "r", value: { answer: "return" } };
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-move-"));
  const file = join(dir, "authority.sqlite");
  const handles = [];
  function connect() {
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
    handles.push(db);
    return db;
  }
  t.after(() => {
    for (const db of handles) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const a = connect(), b = connect(), audit = connect();
  audit.exec("CREATE TABLE native(kind TEXT, item TEXT) STRICT");
  const left = facts(source), right = facts(destination);
  const owner = openHandover(a, origin, () => left);
  const next = openHandover(b, origin, () => right);
  assert.equal(owner.register(), "applied");
  const reopen = () => openHandover(connect(), origin, () => right);
  const log = (db, kind) => item => {
    db.prepare("INSERT INTO native VALUES (?,?)").run(kind, item.id);
    return true;
  };
  const rows = () => audit.prepare("SELECT kind, item FROM native ORDER BY rowid").all().map(r => [r.kind, r.item]);
  const never = () => assert.fail("unexpected effect");
  return { left, right, owner, next, a, b, log, rows, never, reopen, file };
}

test("M12.5 a damaged entry or failed native write cannot move the import cursor", t => {
  const { owner, next, right, a, b, log, rows, never, reopen } = setup(t);
  assert.equal(owner.register(), "duplicate");
  assert.equal(owner.write(1, first, log(a, "send")), "applied");
  assert.equal(owner.write(1, second, log(a, "send")), "applied");
  const ticket = owner.prepare(move);
  assert.deepEqual(owner.prepare(move), ticket);
  assert.equal(ticket.through, 2);
  const one = owner.export(ticket, 1);
  const two = owner.export(ticket, 2);
  assert.throws(() => owner.write(1, { id: "extra", value: true }, never), { code: "stale" });
  assert.throws(() => next.write(2, second, never), { code: "stale" });
  assert.throws(() => next.stage(two, never), { code: "gap" });
  assert.throws(() => next.stage({ ...one, entry: { ...one.entry, value: "approved" } }, never), { code: "conflict" });
  assert.throws(() => next.stage({ ...one, ticket: { ...ticket, through: 1 } }, never), { code: "conflict" });
  assert.equal(next.position(ticket), 0);
  assert.equal(next.stage(one, log(b, "stage")), "applied");
  assert.equal(reopen().stage(one, never), "duplicate");
  assert.throws(() => next.activate(ticket, never), { code: "gap" });
  assert.throws(() => next.stage(two, entry => {
    log(b, "partial")(entry);
    return false;
  }), { code: "unconfirmed" });
  assert.equal(reopen().position(ticket), 1);
  assert.throws(() => next.stage(two, entry => {
    log(b, "revoked")(entry);
    right.authorized = false;
    return true;
  }), { code: "denied" });
  right.authorized = true;
  assert.equal(next.position(ticket), 1);
  assert.equal(next.stage(two, log(b, "stage")), "applied");
  assert.equal(next.position(ticket), 2);
  assert.deepEqual(rows(), [["send", "q"], ["send", "r"], ["stage", "q"], ["stage", "r"]]);
});

test("P07.U03 M12.3 current session, pair, subscription and old writer evidence control activation", t => {
  const { owner, next, right, a, b, log, rows, never } = setup(t);
  const ticket = owner.prepare(move);
  const other = { ...origin, operation: { ...origin.operation, session: destination.session, target: destination.target } };
  assert.throws(() => openHandover(a, other, () => ({ ...facts(destination), origin: other })).register(),
    { code: "conflict" });
  assert.deepEqual(next.inspect(), { kind: "importing", ticket });
  for (const field of ["authoritative", "authorized", "workspaceRead", "subscriptionConfirmed", "sourceFenced"]) {
    right[field] = false;
    assert.throws(() => next.activate(ticket, never), { code: "denied" });
    right[field] = true;
  }
  for (const actor of [{ ...destination, session: source.session }, { ...destination, connectionGeneration: 1 },
    { ...destination, target: { ...destination.target, instance: "reinstalled" } },
    { ...destination, target: { ...destination.target, pairGeneration: 5 } }]) {
    right.actor = actor;
    assert.throws(() => next.activate(ticket, never), { code: "denied" });
  }
  right.actor = destination;
  right.origin = { ...origin, remoteTask: "native-8" };
  assert.throws(() => next.activate(ticket, never), { code: "denied" });
  right.origin = origin;
  assert.throws(() => next.activate(ticket, () => {
    b.prepare("INSERT INTO native VALUES ('switch','wrong')").run();
    right.sourceFenced = false;
    return true;
  }), { code: "denied" });
  right.sourceFenced = true;
  assert.deepEqual(rows(), []);
  assert.equal(next.activate(ticket, () => true).kind, "activated");
  assert.deepEqual(next.inspect(), { kind: "active", writer: destination, epoch: 2, through: 0 });
  assert.throws(() => owner.withdraw(ticket), { code: "conflict" });
  assert.throws(() => owner.write(1, first, never), { code: "stale" });
  assert.throws(() => next.write(1, first, never), { code: "stale" });
  right.authoritative = false;
  assert.throws(() => next.write(2, first, never), { code: "denied" });
  right.authoritative = true;
  assert.throws(() => transaction(b, () => next.write(2, first, never)));
  assert.equal(next.write(2, first, log(b, "send")), "applied");
  assert.deepEqual(rows(), [["send", "q"]]);
  const foreign = { ...origin, operation: { ...origin.operation, attempt: "try-3" } };
  const mismatch = openHandover(a, foreign, () => ({ ...facts(source), origin: foreign }));
  assert.throws(() => mismatch.register(), { code: "conflict" });
  assert.throws(() => openHandover(a, other, () => ({ ...facts(destination), origin: other })).register(),
    { code: "conflict" });
});

test("M12.5 a withdrawn request cannot return the next ticket at the same input position", t => {
  const { owner, left, a, log } = setup(t);
  owner.write(1, first, log(a, "send"));
  const old = owner.prepare(move);
  owner.withdraw(old);
  const replacement = { ...move, epoch: 2, id: "replacement" };
  left.move = replacement;
  const active = owner.prepare(replacement);
  assert.equal(active.through, old.through);
  left.move = move;
  assert.throws(() => owner.prepare(move), { code: "conflict" });
  left.move = replacement;
  assert.deepEqual(owner.prepare(replacement), active);
  assert.deepEqual(owner.inspect(), { kind: "importing", ticket: active });
});

test("M12.3 a withdrawn transfer holds its staged session until verified cleanup commits", t => {
  const { owner, next, right, a, b, log, never, reopen } = setup(t);
  const actor = { ...source, session: "unrelated" };
  const different = { ...origin, remoteTask: "native-8", operation: { ...origin.operation,
    requestId: "order-8", principal: "bob", session: actor.session } };
  const incoming = { ...move, source: actor };
  const other = openHandover(a, different, () => ({ ...facts(actor), origin: different, move: incoming }));
  other.register();
  other.write(1, second, log(a, "send"));
  const claimed = { ...different, operation: { ...different.operation,
    target: destination.target, session: destination.session } };
  const direct = openHandover(a, claimed, () => ({ ...facts(destination), origin: claimed }));
  a.exec("CREATE TABLE staging(session TEXT, owner TEXT, value TEXT) STRICT");
  const contents = () => a.prepare("SELECT owner,value FROM staging ORDER BY rowid").all()
    .map(row => [row.owner, row.value]);
  const write = principal => entry => {
    b.prepare("INSERT INTO staging VALUES (?,?,?)").run(destination.session, principal, JSON.stringify(entry.value));
    return true;
  };
  owner.write(1, first, log(a, "send"));
  const ticket = owner.prepare(move);
  next.stage(owner.export(ticket, 1), write("alice"));
  right.cleanupApproved = true;
  assert.throws(() => next.cleanup(ticket, never), { code: "conflict" });
  right.cleanupApproved = false;
  owner.withdraw(ticket);
  assert.throws(() => other.prepare(incoming), { code: "conflict" });
  assert.throws(() => direct.register(), { code: "conflict" });
  const clean = original => {
    assert.deepEqual(original, ticket);
    return b.prepare("DELETE FROM staging WHERE session=? AND owner=?")
      .run(original.destination.session, original.origin.operation.principal).changes === 1;
  };
  assert.throws(() => next.cleanup(ticket, never), { code: "denied" });
  right.cleanupApproved = true;
  assert.throws(() => next.cleanup({ ...ticket, through: 99 }, never), { code: "conflict" });
  assert.throws(() => next.cleanup(ticket, original => {
    clean(original);
    return false;
  }), { code: "unconfirmed" });
  assert.throws(() => next.cleanup(ticket, original => {
    right.cleanupApproved = false;
    return clean(original);
  }), { code: "denied" });
  assert.deepEqual(contents(), [["alice", JSON.stringify(first.value)]]);
  assert.throws(() => other.prepare(incoming), { code: "conflict" });
  right.cleanupApproved = true;
  assert.equal(next.cleanup(ticket, clean), "applied");
  assert.deepEqual(contents(), []);
  const fresh = other.prepare(incoming);
  const target = openHandover(b, different, () => ({ ...facts(destination), origin: different, move: incoming }));
  target.stage(other.export(fresh, 1), write("bob"));
  assert.equal(reopen().cleanup(ticket, never), "duplicate");
  assert.deepEqual(contents(), [["bob", JSON.stringify(second.value)]]);
});

test("M12.5 restart and reconnect preserve commands and invalidate old input authority", t => {
  const { owner, left, a, b, log, rows, never } = setup(t);
  assert.equal(owner.write(1, first, log(a, "send")), "applied");
  const actor = { ...source, connectionGeneration: 2 };
  const reconnect = { ...move, destination: actor };
  left.move = reconnect;
  const older = owner.prepare(reconnect);
  const current = { ...facts(actor), move: reconnect };
  const fresh = openHandover(b, origin, () => current);
  fresh.stage(owner.export(older, 1), log(b, "stage"));
  fresh.activate(older, () => true);
  assert.equal(fresh.write(2, first, never), "duplicate");
  assert.throws(() => fresh.write(2, { ...first, value: "changed" }, never), { code: "conflict" });
  assert.throws(() => owner.write(1, second, never), { code: "stale" });
  current.move = { id: "rewind", source: actor, destination: source, epoch: 2 };
  assert.throws(() => fresh.prepare(current.move), { code: "stale" });
  assert.deepEqual(rows(), [["send", "q"], ["stage", "q"]]);
});

async function contender(t, file, ticket, mode) {
  const actor = mode === "cancel" ? source : destination;
  const p = fork(new URL("./handover-child.mjs", import.meta.url),
    [file, mode, JSON.stringify(facts(actor)), JSON.stringify(ticket)]);
  t.after(() => { if (p.exitCode === null && p.signalCode === null) p.kill(); });
  const exit = once(p, "exit");
  const receive = async () => (await Promise.race([once(p, "message"), exit]))[0];
  assert.equal(await receive(), "ready");
  const result = receive();
  return { go: () => p.send("resume"), result, exit };
}

for (const trial of [1, 2, 3]) {
  test("M12.3 lose the activation acknowledgment after commit " + trial, { timeout: 15000 }, async t => {
    const { owner, file, reopen, never, rows, b, log, next } = setup(t);
    const ticket = owner.prepare(move);
    const process = await contender(t, file, ticket, "drop");
    process.go();
    assert.deepEqual(await process.exit, [null, "SIGKILL"]);
    const receipt = reopen().activate(ticket, never);
    assert.deepEqual(receipt, { kind: "activated", epoch: 2, writer: destination });
    assert.equal(next.write(receipt.epoch, first, log(b, "send")), "applied");
    assert.equal(reopen().write(receipt.epoch, first, never), "duplicate");
    assert.deepEqual(rows(), [["switch", "resumed"], ["send", "q"]]);
  });
  test("M12.3 competing recovery leaves exactly one writer " + trial, { timeout: 15000 }, async t => {
    const { owner, next, file, never, rows, a, b, log } = setup(t);
    const ticket = owner.prepare(move);
    const peers = await Promise.all(["activate", "cancel"].map(mode => contender(t, file, ticket, mode)));
    for (const p of peers) p.go();
    const results = await Promise.all(peers.map(p => p.result));
    assert.deepEqual(await Promise.all(peers.map(p => p.exit)), [[0, null], [0, null]]);
    assert.equal(results.filter(kind => kind === "conflict").length, 1);
    const moved = results[0] === "activated";
    assert.equal(results[1], moved ? "conflict" : "withdrawn");
    const writer = moved ? next : owner;
    const other = moved ? owner : next;
    assert.throws(() => other.write(2, first, never), { code: "stale" });
    assert.equal(writer.write(2, first, log(moved ? b : a, "send")), "applied");
    assert.deepEqual(rows(), moved ? [["switch", "resumed"], ["send", "q"]] : [["send", "q"]]);
  });
}
