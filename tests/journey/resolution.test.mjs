import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { canonical } from "agentkernel-scheduler/v2";
import { openFlows } from "agentkernel-scheduler/sqlite";
import { openWorkspaces } from "agentkernel-scheduler/workspace";
import { actor, git, gitOutput } from "./fixture.mjs";

const requestBytes = readFileSync(new URL("./resolution-request.json", import.meta.url));
const humanRequest = JSON.parse(requestBytes.toString("utf8"));
const request = JSON.parse(readFileSync(new URL("./automated-request.json", import.meta.url), "utf8"));
const target = "refs/heads/policy-check";
const helper = fileURLToPath(new URL("./resolution-worker.mjs", import.meta.url));
const digest = text => createHash("sha256").update(text).digest("hex");
const issue = "delivery-conflict";
const filename = "artifacts.md";
const owner = "selected";

function authorization(expected, signature, channel) {
  assert.equal(channel.authenticated, true);
  assert.equal(channel.principal, expected.principal);
  assert.equal(channel.source, expected.source);
  assert.equal(channel.role, "approval");
  assert.ok(expected.expiresAtMs > Date.now());
  assert.ok(verify(null, Buffer.from(canonical(expected)), channel.key, Buffer.from(signature, "base64")));
  return {
    id: expected.id, actor: channel.principal, owner: expected.owner, version: expected.version,
    target: expected.request.target, operation: expected.request.operation, allowed: true, expiresAtMs: expected.expiresAtMs,
  };
}

async function sign(t, env, review, candidate) {
  const challenge = {
    id: randomUUID(), request, owner, principal: "ci-resolution-policy", source: "automation",
    previous: candidate.previous, revision: candidate.revision, version: candidate.version,
    patch: candidate.sha256, review, expiresAtMs: Date.now() + 120000,
  };
  const signer = fork(helper, ["policy"], { env, execArgv: [], timeout: 10000 });
  const exit = once(signer, "exit");
  t.after(() => { if (signer.exitCode === null && !signer.signalCode) signer.kill("SIGKILL"); });
  const [publicKey] = await Promise.race([once(signer, "message"), exit]);
  const channel = { principal: "ci-resolution-policy", role: "approval", source: "automation",
    authenticated: true, key: createPublicKey(publicKey) };
  const reply = once(signer, "message");
  signer.send(challenge);
  const [signature] = await Promise.race([reply, exit]);
  assert.deepEqual(await exit, [0, null]);
  assert.throws(() => authorization(challenge, signature, { ...channel, authenticated: false }));
  assert.throws(() => authorization(challenge, signature, { ...channel, role: "editor" }));
  assert.throws(() => authorization({ ...challenge, source: "human" }, signature, channel));
  assert.throws(() => authorization({ ...challenge, version: randomUUID() }, signature, channel));
  assert.throws(() => authorization(challenge, "", channel));
  return { challenge, channel, signature, grant: authorization(challenge, signature, channel) };
}

test("G5 a named human gate stays pending without independent user evidence", t => {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const flows = openFlows(db, issue);
  flows.define({ id: "human-release", version: "1", initial: "authorize", states: {
    authorize: { id: "authorize", worker: "design-owner", approval: true, on: { approve: { terminal: "done" } } },
  } });
  flows.start({ id: "pending", workflow: "human-release", version: "1", input: humanRequest });
  const [gate] = flows.read("pending").pending;
  for (const id of ["ci-approver", "ci-resolution-policy", "design-owner"]) {
    assert.throws(() => flows.claim(gate, actor(id)), /Unauthorized/);
  }
  assert.deepEqual(flows.read("pending").pending, [gate]);
  t.diagnostic(JSON.stringify({ status: "pending", humanApproval: false, request: humanRequest }));
});

test("G5 a resolved Git conflict needs a new review and new approval bound to the selected revision", async t => {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(digest(requestBytes), "1095fa730d594d45d44e9a26c9c09750c0a4e3ea6349a1114b2a6d34692f1b9a");
  assert.equal(request.baseline, "3efcb0dbcdc013af8b4b098a7b71d618d60f7fde");
  assert.equal(request.target, target);
  assert.equal(request.path, filename);
  const reference = name => gitOutput(process.env.GITHUB_WORKSPACE, "show", request.baseline + ":docs/roadmap/" + name);
  const selectedText = reference("agentkernel-v2-capabilities.md").split("\n")[195] + "\n";
  const incomingText = reference("agentkernel-v2-capabilities.md").split("\n")[196] + "\n";
  assert.equal(digest(selectedText), "95b4ece7d697719be5b7ce6c1c48d7b763989eb443b5ac0db3e35b763222960a");
  assert.equal(digest(incomingText), request.previousSha256);
  assert.equal(digest(selectedText + incomingText), request.resolvedSha256);
  const dir = mkdtempSync(join(tmpdir(), "resolution-"));
  const root = join(dir, "workspaces");
  const repository = join(dir, "repo");
  const env = { PATH: process.env.PATH, GITHUB_ACTIONS: "true", HOME: dir };
  const stores = [];
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(repository);
  git(repository, "init", "-q", "-b", "main");
  git(repository, "config", "user.name", "CI resolution fixture");
  git(repository, "config", "user.email", "delivery@example.invalid");
  function commit(directory, text) {
    writeFileSync(join(directory, filename), text);
    git(directory, "add", "--", filename);
    git(directory, "commit", "-qm", "Keep the reviewed delivery rule");
    return git(directory, "rev-parse", "HEAD");
  }
  const base = commit(repository, "Delivery rule pending\n");
  git(repository, "branch", "policy-check", base);
  const open = () => {
    const store = openWorkspaces({ root, repository });
    stores.push(store);
    return store;
  };
  const spaces = open();
  const selected = spaces.prepare(owner, { id: "candidate", base });
  const rival = spaces.prepare("alternate", { id: "alternate", base });
  const initial = commit(selected.directory, selectedText);
  const other = commit(rival.directory, "Unselected proposal\n");
  function inspect(preview, phase) {
    const result = spawnSync(process.execPath, [helper, "review"], { env, timeout: 5000, encoding: "utf8",
      input: JSON.stringify({ repository, preview, phase }) });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.revision, preview.revision);
    assert.equal(report.version, preview.version);
    return report;
  }
  const first = spaces.preview(owner, selected, target);
  const before = inspect(first, "initial");
  assert.equal(before.passed, true);
  const old = await sign(t, env, before, first);
  const concurrent = join(dir, "upstream");
  git(repository, "worktree", "add", "--quiet", concurrent, "policy-check");
  const moved = commit(concurrent, incomingText);
  git(repository, "worktree", "remove", concurrent);
  const conflict = spaces.preview(owner, selected, target);
  assert.equal(conflict.status, "conflict");
  assert.deepEqual(conflict.paths, [filename]);
  assert.throws(() => spaces.apply(selected, first, old.grant), { code: "stale" });
  assert.equal(git(repository, "rev-parse", target), moved);
  const cwd = selected.directory;
  assert.throws(() => git(cwd, "merge", "--no-ff", "--no-commit", moved), error => error.status === 1);
  assert.equal(git(cwd, "diff", "--name-only", "--diff-filter=U"), filename);
  assert.match(readFileSync(join(cwd, filename), "utf8"), /^<<<<<<< /m);
  assert.throws(() => spaces.capture(owner, selected), { code: "dirty" });
  const combined = [2, 3].map(stage => gitOutput(cwd, "show", ":" + stage + ":" + filename)).join("");
  const resolved = commit(cwd, combined);
  assert.equal(git(cwd, "rev-parse", "HEAD^1"), initial);
  assert.equal(git(cwd, "rev-parse", "HEAD^2"), moved);
  const next = spaces.preview(owner, selected, target);
  assert.equal(next.status, "ready");
  assert.notEqual(next.version, first.version);
  assert.throws(() => spaces.apply(selected, next, old.grant), { code: "denied" });
  assert.throws(() => authorization({ ...old.challenge, version: next.version }, old.signature, old.channel));
  const after = inspect(next, "resolved");
  assert.equal(after.passed, true);
  assert.equal(after.sha256, request.resolvedSha256);
  assert.equal(inspect(first, "resolved").passed, false);
  assert.equal(git(repository, "rev-parse", target), moved);
  const fresh = await sign(t, env, after, next);
  assert.notEqual(fresh.grant.id, old.grant.id);
  assert.throws(() => spaces.apply(rival, next, fresh.grant), { code: "stale" });
  const receipt = spaces.apply(selected, next, fresh.grant);
  spaces.close();
  const resumed = open();
  assert.deepEqual(resumed.apply(selected, next, fresh.grant), receipt);
  assert.equal(receipt.previous, moved);
  assert.equal(git(repository, "rev-parse", target), receipt.revision);
  assert.equal(git(repository, "rev-parse", target + "^2"), resolved);
  assert.equal(git(repository, "rev-list", "--first-parent", "--count", moved + ".." + target), "1");
  assert.equal(gitOutput(repository, "show", target + ":" + filename), selectedText + incomingText);
  assert.equal(git(repository, "rev-parse", "main"), base);
  assert.equal(git(rival.directory, "rev-parse", "HEAD"), other);
  assert.throws(() => git(repository, "merge-base", "--is-ancestor", other, target), error => error.status === 1);
  t.diagnostic(JSON.stringify({ source: "automation", humanApproval: false, conflict: conflict.paths, before, after, receipt }));
});
