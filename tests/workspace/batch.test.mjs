import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openPublicationBatch, openWorkspaces } from "agentkernel-scheduler/workspace";

const target = "refs/heads/delivery", owner = "editor", task = "change-31";
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }).trim();
const commit = (path, text) => {
  writeFileSync(join(path, "guide"), text + "\n");
  git(path, "add", "guide");
  git(path, "commit", "-qm", "Record " + text);
  return git(path, "rev-parse", "HEAD");
};

function fixture(t, policy = "continue", names = ["api", "docs", "agent"]) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  const dir = mkdtempSync(join(tmpdir(), "ak-repositories-"));
  const file = join(dir, "batch.sqlite");
  const cleanup = [];
  t.after(() => {
    for (const item of cleanup) item.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const options = {}, managers = {}, approvals = {};
  const repositories = names.map(name => {
    const repository = join(dir, name), root = join(dir, name + "-work");
    mkdirSync(repository);
    mkdirSync(root, { mode: 0o700 });
    git(repository, "init", "-q", "-b", "main");
    git(repository, "config", "user.name", "Local CI");
    git(repository, "config", "user.email", "isolated@example.invalid");
    const base = commit(repository, "base");
    git(repository, "branch", "delivery", base);
    options[name] = { repository, root };
    const manager = openWorkspaces(options[name]);
    managers[name] = manager;
    cleanup.push(manager);
    const workspace = manager.prepare(owner, { id: task, base });
    commit(workspace.directory, "proposal " + name);
    return { id: name, workspace, target };
  });
  const authority = { owner, task, authorized: true, permissions: ["read", "publish", "release"] };
  const plan = { owner, task, policy, repositories: [...repositories, { id: "vendor", skip: "read-only mirror" }] };
  const requested = [];
  const host = {
    current: () => authority,
    workspace: name => managers[name],
    approval(name) {
      requested.push(name);
      return approvals[name];
    },
  };
  const connect = () => {
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
    cleanup.push(db);
    return db;
  };
  const open = () => openPublicationBatch(connect(), plan, host);
  const work = name => repositories.find(r => r.id === name).workspace;
  const approve = (name, ttl = 60000) => {
    const preview = managers[name].preview(owner, work(name), target);
    assert.equal(preview.status, "ready");
    approvals[name] = { id: name + "-" + preview.version, allowed: true, owner, actor: "ci-policy",
      target, version: preview.version, operation: "apply", expiresAtMs: Date.now() + ttl };
  };
  const rev = name => git(options[name].repository, "rev-parse", target);
  for (const name of names) approve(name);
  return { plan, host, connect, file, options, managers, approvals, requested, approve, work, rev, open, authority };
}

const states = result => result.repositories.map(row => row.status);

test("P12.E01 continue records a real conflict, a skip and two publications, then retries only the repair", t => {
  const f = fixture(t);
  const { repository } = f.options.docs;
  const incoming = commit(repository, "upstream");
  git(repository, "update-ref", target, incoming);
  const result = f.open().publish(["agent", "docs", "api"]);
  assert.equal(result.complete, false);
  assert.deepEqual(states(result), ["published", "conflict", "published", "skipped"]);
  assert.deepEqual(result.repositories[1].paths, ["guide"]);
  assert.equal(result.repositories[3].reason, "read-only mirror");
  const before = f.rev("api");
  assert.equal(result.repositories[0].receipt.revision, before);
  assert.equal(f.rev("docs"), incoming);
  assert.equal(git(f.work("docs").directory, "show", "HEAD:guide"), "proposal docs");
  assert.deepEqual(f.requested, ["api", "agent"]);
  assert.deepEqual(f.open().read(), result);
  const path = f.work("docs").directory;
  assert.throws(() => git(path, "merge", "--no-ff", "--no-commit", incoming), e => e.status === 1);
  commit(path, "reconciled");
  assert.equal(f.open().publish(["docs"]).repositories[1].status, "stale");
  assert.equal(f.rev("docs"), incoming);
  f.approve("docs");
  const done = f.open().publish(["docs"]);
  assert.deepEqual(states(done), ["published", "published", "published", "skipped"]);
  assert.equal(done.complete, false);
  assert.equal(git(repository, "show", target + ":guide"), "reconciled");
  assert.equal(git(repository, "rev-parse", target + "^1"), incoming);
  assert.deepEqual(f.open().publish(["api", "docs", "agent"]), done);
  assert.deepEqual(f.requested, ["api", "agent", "docs", "docs"]);
  assert.equal(f.rev("api"), before);
});

test("M11.4 stop holds later targets across restart, including an omitted unresolved predecessor", t => {
  const f = fixture(t, "stop", ["api", "docs"]);
  f.plan.repositories.pop();
  const api = f.rev("api"), docs = f.rev("docs");
  delete f.approvals.api;
  const fault = f.open().publish(["api", "docs"]);
  assert.deepEqual(states(fault), ["failed", "pending"]);
  assert.equal(fault.repositories[0].code, "denied");
  assert.deepEqual(f.open().publish(["docs"]), fault);
  assert.equal(f.rev("api"), api);
  assert.equal(f.rev("docs"), docs);
  f.approve("api");
  const batch = f.open();
  assert.equal(batch.publish(["api", "docs"]).complete, true);
  assert.notEqual(f.rev("api"), api);
  assert.notEqual(f.rev("docs"), docs);
  assert.equal(f.open().read().complete, true);
});

test("P12.E01 every job, checkout and decision stays bound, and a missing permission starts no work", t => {
  const f = fixture(t, "continue", ["api", "docs"]);
  const original = f.rev("api");
  const batch = f.open();
  assert.throws(() => batch.publish(["api", "missing"]), { code: "invalid" });
  assert.throws(() => batch.publish(["api", "vendor"]), { code: "invalid" });
  assert.throws(() => batch.publish(["api", "api"]));
  assert.throws(() => openPublicationBatch(f.connect(), { ...f.plan, policy: "stop" }, f.host), { code: "conflict" });
  const bad = structuredClone(f.plan);
  bad.repositories[0].target = "refs/heads/main";
  assert.throws(() => openPublicationBatch(f.connect(), bad, f.host), { code: "conflict" });
  const db = f.connect();
  const nested = openPublicationBatch(db, f.plan, f.host);
  db.exec("BEGIN IMMEDIATE");
  assert.throws(() => nested.publish(["api"]), { code: "uncommitted" });
  db.exec("ROLLBACK");
  f.authority.permissions = ["read"];
  assert.throws(() => batch.publish(["api"]), { code: "denied" });
  f.authority.permissions.push("publish");
  f.approvals.api = f.approvals.docs;
  assert.equal(batch.publish(["api"]).repositories[0].status, "stale");
  f.approve("api");
  f.host.approval = () => { f.authority.authorized = false; return f.approvals.api; };
  assert.throws(() => f.open().publish(["api"]), { code: "denied" });
  assert.throws(() => batch.read(), { code: "denied" });
  assert.equal(f.rev("api"), original);
});

test("P12.E02 only the confirmed repository with a stopped, matching and clean checkout is released", t => {
  const f = fixture(t, "continue", ["api", "docs"]);
  const batch = f.open();
  const api = f.work("api"), docs = f.work("docs");
  const stopped = { instance: api.instance, stopped: true };
  batch.publish(["api"]);
  assert.throws(() => batch.release("docs", { ...stopped, instance: docs.instance }), { code: "unconfirmed" });
  assert.throws(() => batch.release("api", { ...stopped, instance: docs.instance }), { code: "stale" });
  assert.equal(batch.release("api", { ...stopped, stopped: false }).reason, "active");
  const extra = join(api.directory, "scratch");
  writeFileSync(extra, "keep");
  assert.equal(batch.release("api", stopped).reason, "dirty");
  assert.equal(readFileSync(extra, "utf8"), "keep");
  rmSync(extra);
  const archive = f.open().release("api", stopped);
  assert.equal(archive.status, "released");
  assert.equal(existsSync(api.directory), false);
  assert.equal(existsSync(docs.directory), true);
  assert.deepEqual(f.open().release("api", stopped), archive);
});

function interrupt(f, repository, before = false) {
  const fault = spawnSync(process.execPath, [fileURLToPath(new URL("./batch-crash.mjs", import.meta.url))], {
    input: JSON.stringify({ file: f.file, plan: f.plan, options: f.options[repository],
      grant: f.approvals[repository], before, repository }),
    encoding: "utf8", timeout: 10000,
  });
  assert.equal(fault.signal, "SIGKILL", fault.stderr);
  return fault;
}

test("P12.E01 continue recovers a later commit while the first repository is unavailable", t => {
  const f = fixture(t, "continue", ["api", "docs"]);
  f.plan.repositories.pop();
  interrupt(f, "api");
  interrupt(f, "docs");
  const api = f.rev("api"), docs = f.rev("docs");
  const batch = f.open();
  assert.deepEqual(states(batch.read()), ["unknown", "unknown"]);
  f.managers.api.close();
  const partial = batch.recover();
  assert.deepEqual(states(partial), ["unknown", "published"]);
  assert.equal(partial.repositories[1].receipt.revision, docs);
  assert.deepEqual(f.open().publish(["api", "docs"]), partial);
  const reopened = openWorkspaces(f.options.api);
  t.after(() => reopened.close());
  f.host.workspace = id => {
    if (id === "docs") throw Object.assign(new Error("Published records need no lookup"), { code: "denied" });
    return reopened;
  };
  const complete = f.open().recover();
  assert.equal(complete.complete, true);
  assert.deepEqual(complete.repositories.map(row => row.receipt.revision), [api, docs]);
  assert.deepEqual([f.rev("api"), f.rev("docs")], [api, docs]);
  assert.deepEqual(f.requested, []);
});

test("F17 revocation during a failed receipt lookup prevents any further recovery", t => {
  const f = fixture(t, "continue", ["api", "docs"]);
  f.plan.repositories.pop();
  interrupt(f, "api");
  interrupt(f, "docs");
  const batch = f.open();
  const visited = [];
  f.host.workspace = name => {
    visited.push(name);
    if (name === "api") {
      f.authority.permissions = ["read"];
      throw new Error("offline");
    }
    return f.managers[name];
  };
  assert.throws(() => batch.recover(), { code: "denied" });
  assert.deepEqual(visited, ["api"]);
  assert.deepEqual(states(batch.read()), ["unknown", "unknown"]);
  f.authority.permissions.push("publish");
  f.host.workspace = () => { throw Object.assign(new Error("revoked"), { code: "denied" }); };
  assert.throws(() => batch.recover(), { code: "denied" });
});

test("P12.E01 stop leaves the later target untouched until the first receipt becomes readable", t => {
  const f = fixture(t, "stop", ["api", "docs"]);
  f.plan.repositories.pop();
  interrupt(f, "api");
  const docs = f.rev("docs");
  f.host.workspace = () => { throw new Error("offline"); };
  assert.deepEqual(states(f.open().recover()), ["unknown", "pending"]);
  assert.deepEqual(states(f.open().publish(["docs"])), ["unknown", "pending"]);
  assert.equal(f.rev("docs"), docs);
  f.host.workspace = name => f.managers[name];
  assert.deepEqual(states(f.open().recover()), ["published", "pending"]);
  assert.equal(f.rev("docs"), docs);
  assert.equal(f.open().publish(["docs"]).complete, true);
});

for (let round = 1; round <= 3; round++) {
  test("F17 M11.4 recover a Git receipt after the publisher died before the batch commit " + round, t => {
    const f = fixture(t, "continue", ["api"]);
    f.plan.repositories.pop();
    const before = f.rev("api");
    interrupt(f, "api");
    const after = f.rev("api");
    assert.notEqual(after, before);
    assert.equal(git(f.options.api.repository, "rev-parse", target + "^"), before);
    delete f.approvals.api;
    const batch = f.open();
    assert.deepEqual(states(batch.read()), ["unknown"]);
    assert.equal(f.rev("api"), after);
    const found = batch.recover();
    assert.equal(found.complete, true);
    assert.equal(found.repositories[0].receipt.revision, after);
    assert.deepEqual(batch.publish(["api"]), found);
    assert.deepEqual(f.requested, []);
    assert.equal(f.rev("api"), after);
  });
}

test("F17 a missing receipt cannot authorize a retry before independent writer fencing", t => {
  const f = fixture(t, "continue", ["api"]);
  const before = f.rev("api");
  const fault = interrupt(f, "api", true);
  assert.equal(f.open().recover().repositories[0].status, "unknown");
  assert.equal(f.open().publish(["api"]).repositories[0].status, "unknown");
  assert.equal(f.rev("api"), before);
  assert.deepEqual(f.requested, []);
  const old = f.approvals.api.id;
  f.host.fenced = (name, decision) => name === "api" && decision === old && fault.signal === "SIGKILL";
  assert.equal(f.open().recover().repositories[0].code, "not-published");
  assert.equal(f.rev("api"), before);
  f.approvals.api.id = "second";
  const done = f.open().publish(["api"]);
  assert.equal(done.repositories[0].receipt.decision, "second");
  assert.notEqual(f.rev("api"), before);
});
