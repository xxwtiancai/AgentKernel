import assert from "node:assert/strict";
import { execFileSync, fork, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openWorkspaces } from "agentkernel-scheduler/workspace";

const helper = fileURLToPath(new URL("./prepare.mjs", import.meta.url));
const owner = "editor", target = "refs/heads/delivery";
function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }).trim();
}
const read = file => readFileSync(file, "utf8");
function commit(dir, value, path = "draft") {
  writeFileSync(join(dir, path), value + "\n");
  git(dir, "add", "--", path);
  git(dir, "commit", "-qm", "Record " + value);
  return git(dir, "rev-parse", "HEAD");
}

function fixture(t) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  const parent = mkdtempSync(join(tmpdir(), "ak-git-"));
  const repository = join(parent, "source");
  const root = join(parent, "spaces");
  const managers = [];
  t.after(() => {
    for (const manager of managers) manager.close();
    rmSync(parent, { recursive: true, force: true });
  });
  mkdirSync(repository);
  mkdirSync(root, { mode: 0o700 });
  git(repository, "init", "-q", "-b", "main");
  git(repository, "config", "user.name", "Local CI");
  git(repository, "config", "user.email", "isolated@example.invalid");
  writeFileSync(join(repository, ".gitignore"), ".cache\n");
  git(repository, "add", ".gitignore");
  const base = commit(repository, "initial");
  git(repository, "branch", "delivery", base);
  const open = () => {
    const manager = openWorkspaces({ repository, root });
    managers.push(manager);
    return manager;
  };
  return { repository, root, base, open, manager: open(), log: join(parent, "created.jsonl") };
}
const stopped = item => ({ instance: item.instance, stopped: true });
const permit = (review, operation = "apply") => ({
  id: "authorization-" + operation, owner, actor: "reviewer", allowed: true,
  operation, target, version: review.version, expiresAtMs: Date.now() + 60_000,
});

test("M11.1 two processes reuse a single checkout and retry after a killed initializer", async t => {
  const { manager, repository, root, base, log } = fixture(t);
  manager.close();
  const args = [repository, root, base, log];
  const killed = spawnSync(process.execPath, [helper, ...args, "crash"], { timeout: 10000 });
  assert.equal(killed.signal, "SIGKILL", killed.stderr?.toString());
  const initial = JSON.parse(read(log));
  const run = async () => {
    const child = fork(helper, [...args, "retry"], { execArgv: [], timeout: 10000 });
    const exit = once(child, "exit");
    const [item] = await Promise.race([once(child, "message"), exit]);
    assert.deepEqual(await exit, [0, null]);
    return item;
  };
  assert.deepEqual(await Promise.all([run(), run()]), [initial, initial]);
  assert.equal(read(log).trim().split("\n").length, 2);
  assert.equal(git(initial.directory, "rev-parse", "HEAD"), base);
  const trees = git(repository, "worktree", "list", "--porcelain").match(/^worktree /gm);
  assert.equal(trees.length, 2);
});

test("M11.1 failed preparation keeps the original reservation and a successful retry runs once", t => {
  const { manager, base, open } = fixture(t);
  const request = { id: "a", base };
  let first;
  assert.throws(() => manager.prepare(owner, request, item => {
    first = item;
    throw new Error("setup failed");
  }), /setup failed/);
  assert.throws(() => manager.prepare(owner, request), { code: "conflict" });
  assert.throws(() => manager.prepare("other", request, () => {}), { code: "denied" });
  let calls = 0;
  const retry = () => open().prepare(owner, request, () => { calls++; });
  assert.deepEqual(retry(), first);
  assert.deepEqual(retry(), first);
  assert.equal(calls, 1);
});

test("M11.2 and M11.4 two authors edit the same file, one selected commit reaches only the integration branch", t => {
  const { manager, base, repository, open } = fixture(t);
  const a = manager.prepare(owner, { id: "first", base });
  const b = manager.prepare(owner, { id: "second", base });
  assert.notEqual(a.directory, b.directory);
  const selected = commit(a.directory, "accepted");
  const other = commit(b.directory, "other");
  const change = manager.capture(owner, a);
  assert.equal(change.revision, selected);
  assert.equal(createHash("sha256").update(change.patch).digest("hex"), change.sha256);
  assert.match(new TextDecoder().decode(change.patch), /\+accepted/);
  const review = manager.preview(owner, a, target);
  assert.equal(review.status, "ready");
  assert.equal(review.previous, base);
  assert.equal(review.sha256, change.sha256);
  assert.equal(git(repository, "rev-parse", target), base);
  const grant = permit(review);
  for (const invalid of [{ allowed: false }, { owner: "other" }, { actor: "" }, { target: "refs/heads/main" },
    { expiresAtMs: 0 }, { version: other }, { operation: "rollback" }]) {
    assert.throws(() => manager.apply(a, review, { ...grant, ...invalid }), { code: "denied" });
  }
  assert.throws(() => manager.apply(b, review, grant));
  assert.throws(() => manager.apply(a, { ...review, tree: other }, grant));
  const receipt = manager.apply(a, review, grant);
  assert.deepEqual(open().apply(a, review, grant), receipt);
  assert.throws(() => manager.apply(a, { ...review, revision: other }, grant));
  assert.equal(git(repository, "show", target + ":draft"), "accepted");
  assert.equal(git(repository, "rev-parse", target + "^2"), selected);
  assert.equal(git(repository, "rev-parse", "main"), base);
  assert.equal(git(repository, "status", "--porcelain"), "");
  const conflict = manager.preview(owner, b, target);
  assert.equal(conflict.status, "conflict");
  assert.deepEqual(conflict.paths, ["draft"]);
  assert.throws(() => manager.apply(b, conflict, permit(conflict)));
  assert.equal(git(repository, "rev-parse", target), receipt.revision);
  assert.equal(git(b.directory, "rev-parse", "HEAD"), other);
  assert.equal(read(join(b.directory, "draft")), "other\n");
  const undo = permit(receipt, "rollback");
  assert.throws(() => manager.rollback({ ...receipt, previous: other }, undo));
  assert.throws(() => manager.rollback(receipt, grant));
  const reverted = open().rollback(receipt, undo);
  assert.deepEqual(manager.rollback(receipt, undo), reverted);
  assert.equal(git(repository, "show", target + ":draft"), "initial");
  assert.equal(git(repository, "rev-parse", target + "^"), receipt.revision);
  assert.deepEqual(manager.apply(a, review, grant), receipt);
  assert.equal(git(repository, "rev-parse", target), reverted.revision);
});

test("M11.3 stale approval cannot publish a reworked commit, a new target, or unsaved edits", t => {
  const { manager, repository, base } = fixture(t);
  const item = manager.prepare(owner, { id: "review", base });
  commit(item.directory, "one");
  const old = manager.preview(owner, item, target);
  writeFileSync(join(item.directory, "untracked"), "do not lose");
  assert.throws(() => manager.apply(item, old, permit(old)), { code: "dirty" });
  rmSync(join(item.directory, "untracked"));
  commit(item.directory, "two");
  assert.throws(() => manager.apply(item, old, permit(old)), { code: "stale" });
  const fresh = manager.preview(owner, item, target);
  assert.notEqual(fresh.version, old.version);
  const moved = commit(repository, "independent", "another");
  git(repository, "update-ref", target, moved, base);
  assert.throws(() => manager.apply(item, fresh, permit(fresh)), { code: "stale" });
  assert.equal(git(repository, "rev-parse", target), moved);
  const updated = manager.preview(owner, item, target);
  const receipt = manager.apply(item, updated, permit(updated));
  assert.equal(git(repository, "show", target + ":another"), "independent");
  git(repository, "update-ref", target, moved, receipt.revision);
  assert.throws(() => manager.rollback(receipt, permit(receipt, "rollback")), { code: "stale" });
});

test("M11.1 cleanup preserves untracked, modified, ignored and replaced directories", t => {
  const { manager, root, base } = fixture(t);
  for (const name of ["draft", "untracked", ".cache"]) {
    const item = manager.prepare(owner, { id: name, base });
    const file = join(item.directory, name);
    writeFileSync(file, "unsaved");
    assert.deepEqual(manager.release(owner, item, stopped(item)), { status: "preserved", reason: "dirty" });
    assert.equal(read(file), "unsaved");
  }
  const old = manager.prepare(owner, { id: "replaced", base });
  const moved = join(root, "moved");
  renameSync(old.directory, moved);
  mkdirSync(old.directory);
  writeFileSync(join(old.directory, ".git"), read(join(moved, ".git")));
  writeFileSync(join(old.directory, "draft"), "replacement");
  assert.throws(() => manager.release(owner, old, stopped(old)), { code: "stale" });
  assert.equal(read(join(old.directory, "draft")), "replacement");
  const link = manager.prepare(owner, { id: "link", base });
  renameSync(link.directory, join(root, "previous"));
  symlinkSync(old.directory, link.directory, "dir");
  assert.throws(() => manager.release(owner, link, stopped(link)), { code: "stale" });
  assert.equal(read(join(link.directory, "draft")), "replacement");
});

test("M11.4 a stopped owner archives a clean detached candidate once and can recover a new instance", t => {
  const { base, manager, repository, open } = fixture(t);
  const item = manager.prepare(owner, { id: "first", base });
  const revision = commit(item.directory, "recoverable");
  assert.throws(() => manager.release("other", item, stopped(item)), { code: "denied" });
  assert.throws(() => manager.release(owner, item, stopped({ instance: "old" })), { code: "stale" });
  assert.deepEqual(manager.release(owner, item, { ...stopped(item), stopped: false }),
    { status: "preserved", reason: "active" });
  const receipt = manager.release(owner, item, stopped(item));
  assert.equal(receipt.status, "released");
  assert.equal(receipt.revision, revision);
  assert.equal(existsSync(item.directory), false);
  assert.equal(git(repository, "rev-parse", receipt.archive), revision);
  assert.deepEqual(open().release(owner, item, stopped(item)), receipt);
  assert.throws(() => manager.prepare(owner, { id: "first", base }), { code: "stale" });
  const recovered = manager.prepare(owner, { id: "second", base: receipt.revision });
  assert.notEqual(recovered.instance, item.instance);
  assert.equal(read(join(recovered.directory, "draft")), "recoverable\n");
});

test("M11.4 rejects checked-out targets, ambiguous references and an unowned state directory", t => {
  const { root, repository, manager, base } = fixture(t);
  const item = manager.prepare(owner, { id: "review", base });
  commit(item.directory, "changed");
  for (const invalid of ["HEAD", "--help", "refs/heads/main", "refs/heads/a..b", target + "\ncreate refs/heads/extra"]) {
    assert.throws(() => manager.preview(owner, item, invalid));
  }
  assert.throws(() => manager.prepare(owner, { id: "../outside", base: "HEAD" }));
  assert.throws(() => manager.capture(owner, { ...item, directory: repository }));
  assert.throws(() => openWorkspaces({ repository, root: item.directory }));
  assert.throws(() => openWorkspaces({ repository, root: repository }));
  assert.throws(() => openWorkspaces({ repository, root: join(root, "missing") }));
  const foreign = join(root, "unowned");
  mkdirSync(foreign, { mode: 0o700 });
  const file = join(foreign, "workspaces.sqlite");
  const unrelated = new DatabaseSync(file);
  unrelated.exec("CREATE TABLE important(value TEXT)");
  unrelated.close();
  const before = readFileSync(file);
  assert.throws(() => openWorkspaces({ repository, root: foreign }), { code: "root" });
  assert.deepEqual(readFileSync(file), before);
});

for (const operation of ["apply", "rollback"]) {
  test("M11.4 " + operation + " does not write Git refs if approval expires behind another writer", async t => {
    const { manager, root, repository, base } = fixture(t);
    const item = manager.prepare(owner, { id: "candidate", base });
    commit(item.directory, "ready for integration");
    const review = manager.preview(owner, item, target);
    const artifact = operation === "apply" ? review : manager.apply(item, review, permit(review));
    const references = () => git(repository, "for-each-ref", "--format=%(refname) %(objectname)",
      "refs/heads", "refs/agentkernel/receipts");
    const before = references();
    const child = fork(fileURLToPath(new URL("./hold-writer.mjs", import.meta.url)),
      [join(root, "workspaces.sqlite")], { execArgv: [], timeout: 10000 });
    const exit = once(child, "exit");
    t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill(); });
    const [lock] = await Promise.race([once(child, "message"), exit]);
    assert.equal(lock.pid, child.pid);
    const grant = { ...permit(artifact, operation), expiresAtMs: lock.expiresAtMs };
    const entered = Date.now();
    assert.ok(grant.expiresAtMs - entered > 500, "Must exercise an initially valid grant");
    assert.throws(() => operation === "apply" ? manager.apply(item, review, grant) :
      manager.rollback(artifact, grant), { code: "denied" });
    assert.ok(Date.now() >= grant.expiresAtMs);
    assert.deepEqual(await exit, [0, null]);
    assert.equal(references(), before);
    const fresh = { ...permit(artifact, operation), id: "fresh-" + operation };
    const result = operation === "apply" ? manager.apply(item, review, fresh) : manager.rollback(artifact, fresh);
    assert.equal(git(repository, "rev-parse", target), result.revision);
  });
}

test("M11.4 reconnect can inspect an expired approval's receipt without authorizing another write", async t => {
  const { manager, open, repository, base } = fixture(t);
  const item = manager.prepare(owner, { id: "capture", base });
  commit(item.directory, "approved change");
  const review = manager.preview(owner, item, target);
  const grant = { ...permit(review), expiresAtMs: Date.now() + 1500 };
  assert.equal(manager.published(item, review, grant), undefined);
  const receipt = manager.apply(item, review, grant);
  manager.close();
  const resumed = open();
  const undo = { ...permit(receipt, "rollback"), expiresAtMs: grant.expiresAtMs };
  assert.equal(resumed.rolledBack(receipt, undo), undefined);
  const reverted = resumed.rollback(receipt, undo);
  while (Date.now() < grant.expiresAtMs) {
    await new Promise(resolve => setTimeout(resolve, grant.expiresAtMs - Date.now() + 5));
  }
  assert.throws(() => resumed.apply(item, review, grant), { code: "denied" });
  const refs = () => git(repository, "for-each-ref", "--format=%(refname) %(objectname)");
  const before = refs();
  assert.deepEqual(resumed.published(item, review, grant), receipt);
  assert.throws(() => resumed.rollback(receipt, undo), { code: "denied" });
  assert.deepEqual(open().rolledBack(receipt, undo), reverted);
  assert.throws(() => resumed.rolledBack(receipt, { ...undo, expiresAtMs: undo.expiresAtMs + 1 }), { code: "conflict" });
  assert.throws(() => resumed.rolledBack({ ...receipt, previous: receipt.revision }, undo), { code: "stale" });
  assert.throws(() => resumed.rolledBack(receipt, grant), { code: "denied" });
  assert.throws(() => resumed.published(item, review, { ...grant, expiresAtMs: grant.expiresAtMs + 1 }),
    { code: "conflict" });
  assert.throws(() => resumed.published(item, review, { ...grant, actor: "different" }), { code: "conflict" });
  assert.throws(() => resumed.published(item, review, { ...grant, allowed: false }), { code: "denied" });
  assert.throws(() => resumed.published(item, { ...review, revision: reverted.revision }, grant), { code: "stale" });
  assert.throws(() => resumed.published({ ...item, instance: "another" }, review, grant), { code: "stale" });
  assert.equal(git(repository, "rev-parse", target), reverted.revision);
  assert.equal(refs(), before);
});
