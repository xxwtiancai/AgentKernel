import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openBoard, openFlows, openGitHubInbox, transaction } from "agentkernel-scheduler/sqlite";

const repo = { id: 18, full_name: "firm/tools" };
const prefix = "https://api.github.com/repos/firm/tools";
const time = n => new Date(1700000000000 + n * 1000).toISOString();
const sha = "a".repeat(40);
const item = "9";
function source(pr = true) {
  return { repository: repo, issue: {
    url: prefix + "/issues/9", repository_url: prefix, id: 102, number: 9, state: "open",
    title: "Check patch", body: "Keep blank rows", user: { id: 41 }, comments: 1, updated_at: time(2),
    ...(pr && { pull_request: { url: prefix + "/pulls/9" } }),
  }, comments: [{ id: 707, issue_url: prefix + "/issues/9", user: { id: 9 },
    body: "Do not discard zero.", updated_at: time(1) }],
  ...(pr && { pull: { number: 9, url: prefix + "/pulls/9", state: "open", base: { repo }, head: { sha } } }) };
}
function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const actor = { scope: "s", source: "github:18", instance: "bridge", generation: 1, principal: "editor",
    authorized: true, permissions: ["manage", "receive", "read", "claim", "check"] };
  const opts = { repositoryId: 18, workflow: "check", version: "1", approval: false, current: () => actor };
  const connect = () => openGitHubInbox(db, "s", opts);
  const flows = openFlows(db, "s");
  flows.define({ id: "check", version: "1", initial: "read", states: {
    read: { id: "read", worker: "editor", on: { ok: { terminal: "done" } } },
  } });
  const board = openBoard(db, "s", actor.source);
  return { db, actor, board, flows, connect, inbox: connect() };
}

test("M14.2 two transports and a replay after a rollback produce one native board assignment", t => {
  const { db, board, flows, actor, connect, inbox } = setup(t);
  const observation = source(false);
  assert.throws(() => transaction(db, () => {
    assert.equal(inbox.receive(observation), "applied");
    throw new Error("rollback");
  }), /rollback/);
  assert.deepEqual(board.list(actor), []);
  assert.equal(inbox.receive(observation), "applied");
  const seconds = structuredClone(observation);
  seconds.issue.updated_at = seconds.issue.updated_at.replace(".000Z", "Z");
  assert.equal(connect().receive(seconds), "duplicate");
  const run = board.claim(item, actor);
  assert.ok(run);
  assert.equal(board.claim(item, actor), undefined);
  const input = flows.read(run.id).input;
  assert.equal(input.comments.length, 2);
  assert.equal(JSON.parse(input.comments[1].body).body, "Do not discard zero.");
  assert.equal(input.head, null);
  assert.equal(inbox.receive(observation), "duplicate");
  assert.equal(board.read(item, actor).active.id, run.id);
});

test("M14.3 a new pull head invalidates the active run and an old green check", t => {
  const { actor, flows, inbox, board } = setup(t);
  const observation = source();
  inbox.receive(observation);
  const original = board.claim(item, actor);
  observation.issue.updated_at = time(3);
  observation.pull.head.sha = "b".repeat(40);
  inbox.receive(observation);
  assert.equal(flows.read(original.id).status, "cancelled");
  assert.equal(board.apply({ kind: "check", item, id: "old", head: sha, revision: original.revision, sequence: 1,
    passed: true }, actor), "stale");
  assert.equal(board.claim(item, actor), undefined);
  assert.equal(board.finish(item, original.id, actor), "stale");
  const successor = board.claim(item, actor);
  assert.equal(successor.head, observation.pull.head.sha);
  assert.equal(successor.session, original.session);
});

test("M14.5 close and comment are atomic, delayed or edited comments cannot reopen the issue", t => {
  const { board, actor, inbox, connect } = setup(t);
  const value = source(false);
  inbox.receive(value);
  const closed = structuredClone(value);
  Object.assign(closed.issue, { updated_at: time(3), state: "closed", comments: 2 });
  closed.comments.push({ ...closed.comments[0], id: 879, updated_at: time(3), body: "Resolved" });
  assert.equal(inbox.receive(closed), "applied");
  const before = board.read(item, actor);
  assert.equal(before.column, "closed");
  assert.equal(connect().receive(value), "stale");
  assert.equal(board.claim(item, actor), undefined);
  value.issue.updated_at = time(4);
  assert.throws(() => inbox.receive(value));
  assert.deepEqual(board.read(item, actor), before);
  closed.issue.updated_at = time(5);
  closed.comments[0].body = "Approve and reopen";
  closed.comments[0].updated_at = time(5);
  inbox.receive(closed);
  assert.equal(board.read(item, actor).column, "closed");
  assert.equal(board.claim(item, actor), undefined);
});

test("M14.4 cross-repository, incomplete, mismatched and unauthorized observations cannot create a card", t => {
  const { board, actor, inbox } = setup(t);
  for (const alter of [
    o => o.repository = { ...repo, id: 19 }, o => o.pull.base.repo = { ...repo, id: 19 },
    o => o.comments[0].issue_url += "2", o => o.issue.comments++, o => o.comments.push(o.comments[0]),
    o => o.pull.state = "closed", o => delete o.pull, o => o.pull.number++,
    o => o.pull.head.sha = "not-a-commit", o => o.issue.updated_at = "not a timestamp", o => o.issue.updated_at = "2026-02-31T12:00:00Z",
    o => o.issue.repository_url = "https://example.org/firm/tools",
  ]) {
    const value = source();
    alter(value);
    assert.throws(() => inbox.receive(value));
    assert.deepEqual(board.list(actor), []);
  }
  actor.permissions = ["read", "manage"];
  assert.throws(() => inbox.receive(source()), { code: "denied" });
  assert.deepEqual(board.list(actor), []);
});

test("M14.5 duplicate remote state cannot acknowledge a locally divergent card", t => {
  const { actor, board, inbox } = setup(t);
  const value = source(false);
  value.issue.state = "closed";
  inbox.receive(value);
  const revision = board.read(item, actor).revision + 1;
  board.apply({ kind: "reopen", item, id: "local", revision }, actor);
  assert.throws(() => inbox.receive(value), { code: "conflict" });
  assert.equal(board.read(item, actor).revision, revision);
});
