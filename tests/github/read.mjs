import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { openBoard, openGitHubInbox } from "agentkernel-scheduler/sqlite";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const read = name => JSON.parse(readFileSync(name + ".json", "utf8"));
const repository = read("repository");
assert.equal(repository.id, 1513442741);
assert.equal(repository.full_name, "xxwtiancai/AgentKernel");
assert.equal(repository.private, false);
const baseline = { scope: "archive", source: "github:" + repository.id, generation: 1, authorized: true,
  principal: "archive-reader", instance: "job-1", permissions: ["manage", "receive", "read"] };
const options = { repositoryId: repository.id, workflow: "review", version: "1", current: () => baseline };
for (const n of [1, 8]) {
  const issue = read("issue-" + n);
  const pull = read("pull-" + n);
  const comments = read("comments-" + n);
  assert.equal(issue.number, n);
  assert.equal(issue.state, "closed");
  assert.ok(comments.length > 0 && comments.length === issue.comments);
  const source = { repository, issue, pull, comments };
  const db = new DatabaseSync("review.sqlite");
  const inbox = openGitHubInbox(db, baseline.scope, options);
  assert.equal(inbox.receive(source), "applied");
  db.close();

  const reopened = new DatabaseSync("review.sqlite");
  const restored = openGitHubInbox(reopened, baseline.scope, options);
  const board = openBoard(reopened, baseline.scope, restored.source);
  const before = board.read(String(n), baseline);
  assert.equal(before.column, "closed");
  assert.equal(before.head, pull.head.sha);
  assert.equal(before.pending, 3 + comments.length);
  assert.equal(restored.receive(source), "duplicate");
  assert.deepEqual(board.read(String(n), baseline), before);
  assert.equal(board.claim(String(n), { ...baseline, permissions: ["claim"] }), undefined);
  assert.equal(board.take(String(n), { ...baseline, permissions: ["write"] }), undefined);
  console.log(JSON.stringify({ repository: repository.id, number: n, state: before.column, head: before.head,
    comments: comments.length, applied: before.pending, replayed: true, claimed: false, outgoing: false }));
  reopened.close();
}
