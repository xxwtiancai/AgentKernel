import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openBoard, openFlows, transaction } from "agentkernel-scheduler/sqlite";

const scope = "project";
const source = "repository";
const actor = (principal, ...permissions) => ({ scope, source, principal, instance: principal,
  authorized: true, generation: 1, permissions });
const editor = actor("editor", "read", "manage", "receive", "claim");
const worker = actor("worker", "claim", "read");
const human = { ...actor("reviewer", "approve"), human: true };
const checks = actor("build", "check");
const publisher = actor("publish", "write");
const create = (item, extra = {}) => ({ id: "new-" + item, item, kind: "create", revision: 1,
  title: item, workflow: "develop", version: "v1", ...extra });
const comment = (item, id) => ({ item, id, kind: "comment", body: "message/" + id });
const update = (item, kind, revision, details = {}) => ({ id: kind + "-" + revision, item, kind, revision, ...details });
const denied = { code: "denied" };

function fixture(t, options) {
  const dir = mkdtempSync(join(tmpdir(), "board-"));
  const path = join(dir, "project.sqlite");
  const trace = join(dir, "receiver.jsonl");
  const connections = [];
  t.after(() => {
    for (const db of connections) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function connect() {
    const db = new DatabaseSync(path);
    db.exec("PRAGMA busy_timeout=5000");
    connections.push(db);
    const flows = openFlows(db, scope, options);
    const board = openBoard(db, scope, source, options);
    flows.define({ id: "develop", version: "v1", initial: "build", states: {
      build: { id: "build", worker: "worker", on: { ready: { terminal: "done" } } },
    } });
    function complete(run) {
      const step = flows.read(run.id).pending[0];
      const ticket = flows.claim(step, worker);
      flows.complete(ticket, { ending: { outcome: "ready" }, output: "result" }, worker);
    }
    return { board, db, flows, complete };
  }
  return { ...connect(), connect, path, trace, dir };
}

test("M14.4 board-only commits fence restored copies and a former writer cannot acknowledge a send", t => {
  let floor = { generation: 1, revision: 0 };
  const options = { authority: () => floor };
  const { board, db, flows, path, dir, complete, connect } = fixture(t, options);
  const stale = { code: "stale" };
  assert.throws(() => openBoard(db, scope, source), stale);
  const before = flows.watermark();
  assert.throws(() => transaction(db, () => {
    board.apply(create("note"), editor);
    throw new Error("withdrawn");
  }), /withdrawn/);
  assert.deepEqual(flows.watermark(), before);
  assert.equal(board.apply(create("note"), editor), "applied");
  floor = flows.watermark();
  assert.ok(floor.revision > before.revision);
  assert.equal(board.apply(create("note"), editor), "duplicate");
  assert.deepEqual(flows.watermark(), floor);
  const run = board.claim("note", worker);
  complete(run);
  const settled = flows.watermark();
  assert.equal(board.finish("note", run.id, worker), "done");
  assert.ok(flows.watermark().revision > settled.revision);
  const backup = join(dir, "before-send.sqlite");
  copyFileSync(path, backup);
  const write = board.take("note", publisher);
  assert.equal(write.attempt, 1);
  floor = flows.watermark();
  const copy = new DatabaseSync(backup);
  try {
    assert.throws(() => openBoard(copy, scope, source, options), stale);
  } finally {
    copy.close();
  }
  floor = { ...floor, generation: 2 };
  for (const operation of [
    () => board.read("note", editor), () => board.list(editor), () => board.claim("note", worker),
    () => board.finish("note", run.id, worker), () => board.apply(comment("note", "late"), editor),
    () => board.take("note", publisher), () => board.outstanding("note", publisher),
    () => board.record(write, "accepted", publisher),
  ]) assert.throws(operation, stale);
  const next = connect();
  assert.deepEqual(next.board.outstanding("note", publisher), write);
  assert.throws(() => next.board.record(write, "accepted", { ...publisher, generation: 2 }), denied);
  assert.equal(next.board.record(write, "accepted", publisher), "accepted");
  const accepted = next.flows.watermark();
  assert.ok(accepted.revision > floor.revision);
  assert.equal(next.board.record(write, "accepted", publisher), "duplicate");
  assert.equal(next.board.take("note", publisher), undefined);
  assert.deepEqual(next.flows.watermark(), accepted);
});

test("M14.1 a source, a board scope and each live permission are checked outside the event", t => {
  const { board, db } = fixture(t);
  const initial = create("task", { owner: "worker", labels: ["one"], priority: 7, team: "red", goal: "ship" });
  for (const authority of [{ ...editor, authorized: false }, { ...editor, source: "other" },
    { ...editor, scope: "elsewhere" }, worker]) assert.throws(() => board.apply(initial, authority), denied);
  assert.throws(() => board.apply({ ...initial, principal: "editor" }, worker), denied);
  assert.throws(() => transaction(db, () => {
    board.apply(initial, editor);
    throw new Error("rollback");
  }), /rollback/);
  assert.throws(() => board.read("task", worker));
  assert.equal(board.apply(initial, editor), "applied");
  assert.equal(board.apply(initial, editor), "duplicate");
  assert.throws(() => board.apply({ ...initial, owner: "other" }, editor), { code: "conflict" });
  assert.throws(() => board.read("task", publisher), denied);
  assert.throws(() => board.claim("task", editor), denied);
  assert.throws(() => board.claim("task", { ...worker, generation: 0 }), denied);
  assert.equal(board.read("task", worker).team, "red");
  assert.equal(board.claim("task", worker).owner, "worker");
  assert.equal(board.read("task", worker).column, "running");
});

test("M14.1 two claimants see one ready item and create one durable dispatch", async t => {
  const { board, flows, path, trace } = fixture(t);
  board.apply(create("shared"), editor);
  const children = [worker, editor].map(() => fork(new URL("./board-child.mjs", import.meta.url), [], { timeout: 10000 }));
  t.after(() => {
    for (const child of children) if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
  });
  const exits = children.map(child => once(child, "exit"));
  const ready = children.map((child, i) => Promise.race([once(child, "message").then(([state]) => state), exits[i]]));
  children.forEach((child, i) => child.send({ actor: [worker, editor][i], path, trace }));
  assert.deepEqual(await Promise.all(ready), ["ready", "ready"]);
  for (const child of children) child.send("go");
  assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
  const received = readFileSync(trace, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.equal(received.length, 1);
  const { active } = board.read("shared", editor);
  assert.deepEqual(received, [{ actor: active.owner, run: active.id }]);
  assert.equal(flows.read(active.id).pending.length, 1);
  assert.equal(board.claim("shared", worker), undefined);
});

test("M14.1 dependency release cannot override a deliberate hold or an unapproved revision", t => {
  const { board, complete } = fixture(t);
  board.apply(create("base"), editor);
  board.apply(create("next", { after: ["base"], approval: true }), editor);
  board.apply(update("next", "hold", 2, { reason: "waiting for vendor" }), editor);
  assert.equal(board.claim("next", worker), undefined);
  const base = board.claim("base", worker);
  complete(base);
  assert.equal(board.finish("base", base.id, worker), "done");
  assert.equal(board.read("next", worker).hold, "waiting for vendor");
  assert.equal(board.claim("next", worker), undefined);
  board.apply(update("next", "release", 3), editor);
  assert.equal(board.claim("next", worker), undefined);
  const vote = { kind: "approve", id: "approval", item: "next", head: null, revision: 3, sequence: 1, passed: true };
  assert.throws(() => board.apply(vote, { ...human, human: false }), denied);
  assert.equal(board.apply({ ...vote, id: "old", revision: 2 }, human), "stale");
  assert.equal(board.apply(vote, human), "applied");
  const run = board.claim("next", worker);
  complete(run);
  board.apply(comment("base", "later"), editor);
  assert.equal(board.finish("next", run.id, worker), "stale");
  assert.equal(board.take("next", publisher), undefined);
  assert.equal(board.read("next", worker).column, "blocked");
});

test("M14.2 successive comments keep one session, separate input sets and no stale write", t => {
  const { board, complete, connect } = fixture(t);
  board.apply(create("issue"), editor);
  board.apply(comment("issue", "a"), editor);
  const first = board.claim("issue", worker);
  assert.deepEqual(first.events, ["new-issue", "a"]);
  assert.equal(board.apply(comment("issue", "b"), editor), "applied");
  assert.equal(board.apply(comment("issue", "b"), editor), "duplicate");
  assert.throws(() => board.apply({ ...comment("issue", "b"), body: "different" }, editor), { code: "conflict" });
  complete(first);
  assert.throws(() => board.finish("issue", first.id, { ...worker, generation: 2 }), denied);
  assert.equal(board.finish("issue", first.id, worker), "continued");
  assert.equal(board.take("issue", publisher), undefined);
  const newer = connect();
  const second = newer.board.claim("issue", worker);
  assert.equal(first.session, second.session);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(second.events, ["b"]);
  assert.deepEqual(newer.flows.read(second.id).input.comments, [{ id: "b", principal: "editor", body: "message/b" }]);
  assert.equal(board.finish("issue", first.id, worker), "duplicate");
  newer.complete(second);
  assert.equal(newer.board.finish("issue", second.id, worker), "done");
  assert.equal(board.read("issue", editor).column, "done");
});

test("M14.5 closing during work prevents dispatch but preserves concurrent comments across reopening", t => {
  const { board, connect, flows } = fixture(t);
  board.apply(create("issue"), editor);
  const run = board.claim("issue", worker);
  const ticket = flows.claim(flows.read(run.id).pending[0], worker);
  board.apply(update("issue", "close", 2), editor);
  const other = connect();
  other.board.apply(comment("issue", "last"), editor);
  assert.equal(other.board.read("issue", editor).column, "closed");
  assert.equal(other.board.claim("issue", worker), undefined);
  assert.throws(() => flows.complete(ticket, { ending: { outcome: "ready" } }, worker));
  assert.equal(other.board.apply(update("issue", "reopen", 1), editor), "stale");
  other.board.apply(update("issue", "reopen", 3), editor);
  assert.equal(other.board.claim("issue", worker), undefined);
  assert.throws(() => other.board.finish("issue", run.id, worker));
  assert.throws(() => other.board.finish("issue", run.id, { ...worker, retiredRun: run.id }), denied);
  assert.equal(other.board.finish("issue", run.id, { ...worker, retiredRun: run.id, permissions: ["retire"] }), "stale");
  const resumed = other.board.claim("issue", worker);
  assert.deepEqual(other.flows.read(resumed.id).input.comments.map(c => c.id), ["last"]);
  assert.equal(resumed.session, run.session);
});

test("M14.3 old or repeated checks cannot approve a different PR head or a closed pull request", t => {
  const { board, complete } = fixture(t);
  board.apply(create("pr", { head: "commit-A" }), editor);
  const initial = board.claim("pr", worker);
  complete(initial);
  assert.equal(board.finish("pr", initial.id, worker), "review");
  assert.equal(board.take("pr", publisher), undefined);
  const check = { kind: "check", item: "pr", id: "check-A", revision: 1, head: "commit-A", sequence: 1, passed: true };
  board.apply(update("pr", "head", 2, { head: "commit-B" }), editor);
  assert.equal(board.apply(check, checks), "stale");
  const current = board.claim("pr", worker);
  complete(current);
  board.finish("pr", current.id, worker);
  const pass = { ...check, id: "check-B", head: "commit-B", revision: 2, sequence: 3 };
  assert.equal(board.apply(pass, checks), "applied");
  assert.equal(board.apply({ ...pass, id: "late", passed: false, sequence: 2 }, checks), "stale");
  const intent = board.take("pr", publisher);
  assert.equal(intent.head, "commit-B");
  assert.equal(intent.kind, "merge_ready");
  board.apply(update("pr", "close", 3), editor);
  assert.equal(board.record(intent, "accepted", publisher), "stale");
  assert.equal(board.take("pr", publisher), undefined);
  assert.equal(board.read("pr", editor).column, "closed");
});

test("M14.4 a lost receiver ACK is reconciled without a second external write", t => {
  const { board, db, dir, connect, complete } = fixture(t);
  board.apply(create("a"), editor);
  const run = board.claim("a", worker);
  complete(run);
  board.finish("a", run.id, worker);
  assert.throws(() => board.take("a", worker), denied);
  assert.throws(() => transaction(db, () => board.take("a", publisher)));
  const first = board.take("a", publisher);
  assert.equal(board.record(first, "not-sent", publisher), "retry");
  const retry = board.take("a", publisher);
  assert.equal(first.id, retry.id);
  assert.equal(retry.attempt, 2);
  assert.equal(board.record(first, "accepted", publisher), "stale");
  const receiver = new DatabaseSync(join(dir, "external.sqlite"));
  t.after(() => receiver.close());
  receiver.exec("CREATE TABLE delivered(id TEXT PRIMARY KEY, body TEXT) STRICT");
  receiver.prepare("INSERT INTO delivered VALUES(?,?)").run(retry.id, retry.run);
  assert.equal(board.record(retry, "unknown", publisher), "unknown");
  const restored = connect();
  assert.deepEqual(restored.board.outstanding("a", publisher), retry);
  assert.equal(restored.board.take("a", publisher), undefined);
  assert.throws(() => restored.board.record({ ...retry, run: "other" }, "accepted", publisher));
  assert.throws(() => restored.board.record(retry, "accepted", { ...publisher, instance: "new" }), denied);
  assert.equal(receiver.prepare("SELECT body FROM delivered WHERE id=?").get(retry.id).body, run.id);
  assert.equal(restored.board.record(retry, "accepted", publisher), "accepted");
  assert.equal(restored.board.record(retry, "accepted", publisher), "duplicate");
  assert.throws(() => restored.board.apply({ ...comment("a", "callback"), origin: retry.id }, editor));
  assert.equal(restored.board.apply(comment("a", "callback"), { ...editor, origin: retry.id }), "echo");
  assert.equal(board.claim("a", worker), undefined);
  assert.equal(receiver.prepare("SELECT count(*) AS n FROM delivered").get().n, 1);
});

test("M14.2 a withdrawn review cannot be revived by a later approval on the same revision", t => {
  const { board, complete } = fixture(t);
  board.apply(create("design", { approval: true, thread: "conversation" }), editor);
  const vote = (sequence, passed) => board.apply({ kind: "approve", item: "design",
    id: "decision/" + sequence, revision: 1, sequence, head: null, passed }, human);
  vote(1, true);
  const first = board.claim("design", worker);
  complete(first);
  vote(2, false);
  vote(3, true);
  assert.equal(board.finish("design", first.id, worker), "stale");
  assert.equal(board.take("design", publisher), undefined);
  const next = board.claim("design", worker);
  assert.notEqual(next.id, first.id);
  assert.equal(next.session, first.session);
  assert.deepEqual(next.events, first.events);
  complete(next);
  assert.equal(board.finish("design", next.id, worker), "done");
});

test("M14.5 a new prerequisite result invalidates old completed work until re-evaluation", t => {
  const { board, complete } = fixture(t);
  const finish = item => {
    const run = board.claim(item, worker);
    complete(run);
    assert.equal(board.finish(item, run.id, worker), "done");
    return run;
  };
  board.apply(create("build"), editor);
  board.apply(create("verify", { priority: 3, after: ["build"] }), editor);
  assert.deepEqual(board.list(editor).map(c => [c.item, c.column]), [["verify", "blocked"], ["build", "ready"]]);
  const original = finish("build");
  assert.deepEqual(finish("verify").prerequisites, [original.id]);
  board.apply(comment("build", "new-work"), editor);
  assert.equal(board.read("verify", editor).column, "blocked");
  const updated = finish("build");
  assert.equal(board.read("verify", editor).column, "ready");
  assert.equal(board.take("verify", publisher), undefined);
  assert.deepEqual(finish("verify").prerequisites, [updated.id]);
});

test("M14.4 a failed checkpoint leaves the source event available for the same authorized claimant", t => {
  const { db, board, flows } = fixture(t);
  board.apply(create("delivery", { workflow: "missing" }), editor);
  assert.throws(() => board.claim("delivery", worker));
  assert.equal(board.read("delivery", editor).column, "ready");
  flows.define({ id: "missing", version: "v1", initial: "resolve", states: {
    resolve: { id: "resolve", worker: "worker", on: { done: { terminal: "done" } } },
  } });
  let attempted;
  assert.throws(() => transaction(db, () => {
    attempted = board.claim("delivery", worker);
    throw new Error("rollback");
  }), /rollback/);
  assert.throws(() => flows.read(attempted.id));
  assert.equal(board.claim("delivery", worker).id, attempted.id);
});

test("M14.2 reassignment waits for a trusted retirement of an outstanding old execution", t => {
  const { board, flows } = fixture(t);
  board.apply(create("move", { owner: "worker" }), editor);
  const old = board.claim("move", worker);
  flows.claim(flows.read(old.id).pending[0], worker);
  board.apply(update("move", "assign", 2, { owner: "editor" }), editor);
  assert.equal(board.claim("move", editor), undefined);
  assert.throws(() => board.claim("move", worker), denied);
  const reaper = actor("supervisor", "retire");
  assert.throws(() => board.finish("move", old.id, { ...reaper, retiredRun: "other" }), denied);
  assert.equal(board.finish("move", old.id, { ...reaper, retiredRun: old.id }), "stale");
  const next = board.claim("move", editor);
  assert.equal(next.owner, "editor");
  assert.equal(next.session, old.session);
  assert.notEqual(next.id, old.id);
});
