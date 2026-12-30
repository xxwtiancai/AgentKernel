import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createRoster, updateRoster } from "agentkernel-scheduler/v2";
import { openBoard, openContext, openFlows, openTriggers } from "agentkernel-scheduler/sqlite";
import { openWorkspaces } from "agentkernel-scheduler/workspace";
import { actor, git, scope, target } from "./fixture.mjs";

const agent = fileURLToPath(new URL("./worker.mjs", import.meta.url));
const source = "fixture-repository";
const coordinator = { ...actor("coordinator"), scope, source, permissions: ["manage", "claim", "write", "read"] };
const definition = {
  id: "repair", version: "1", initial: "edit",
  states: {
    edit: { id: "edit", worker: "author", items: ["linear", "sorted"], maxLoops: 2,
      resultFields: { revision: "string" }, on: { ready: { next: "review" } } },
    review: { id: "review", worker: "reviewer", on: { revise: { next: "edit" }, passed: { next: "approval" } } },
    approval: { id: "approval", worker: "ci-approver",
      on: { approved: { next: "publish" }, rejected: { terminal: "cancelled" } } },
    publish: { id: "publish", worker: "publisher", on: { applied: { terminal: "done" } } },
  },
};

function setup(t) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  const dir = mkdtempSync(join(tmpdir(), "journey-"));
  const repository = join(dir, "repository");
  const root = join(dir, "workspaces");
  const file = join(dir, "flow.sqlite");
  const journal = join(dir, "actions.jsonl");
  const stores = [];
  t.after(() => {
    for (const { db, spaces } of stores) {
      if (db.isOpen) db.close();
      spaces.close();
    }
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(repository);
  mkdirSync(root, { mode: 0o700 });
  git(repository, "init", "-q", "-b", "main");
  git(repository, "config", "user.name", "Delivery fixture");
  git(repository, "config", "user.email", "delivery@example.invalid");
  writeFileSync(join(repository, "queue.mjs"), "export const first = jobs => jobs[0] ?? null;\n");
  git(repository, "add", "queue.mjs");
  git(repository, "commit", "-qm", "Reproduce selection of blocked work");
  const base = git(repository, "rev-parse", "HEAD");
  git(repository, "branch", "delivery", base);
  const open = () => {
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout=5000");
    const store = { db, spaces: openWorkspaces({ repository, root }), flows: openFlows(db, scope),
      board: openBoard(db, scope, source) };
    stores.push(store);
    return store;
  };
  const first = open();
  first.flows.define(definition);
  const triggers = openTriggers(first.db, scope);
  triggers.define({ id: "new-issue", version: "1", source, kind: "issue" });
  const event = { kind: "issue", id: "ticket-72", source, payload: { item: "72", title: "Earliest ready job, stable ties" } };
  assert.equal(triggers.deliver("new-issue", event), "queued");
  triggers.claim("new-issue", ({ input }) => first.board.apply({
    ...input.payload, id: input.id, kind: "create", revision: 1,
    workflow: definition.id, version: definition.version,
  }, coordinator) === "applied");
  const run = first.board.claim("72", coordinator);
  assert.deepEqual(run.events, [event.id]);
  assert.equal(triggers.deliver("new-issue", event), "duplicate");
  assert.equal(triggers.claim("new-issue", () => assert.fail("issue was delivered twice")), undefined);
  assert.equal(first.board.claim("72", coordinator), undefined);
  const processEnv = { GITHUB_ACTIONS: "true", PATH: process.env.PATH, HOME: dir };
  return { ...first, dir, repository, root, file, journal, base, run: run.id, open, processEnv };
}

function reviewContext(db, run) {
  const space = { scope, kind: "run", id: run };
  const identity = actor => ({ scope, actor, generation: 1, instance: actor });
  const author = identity("coordinator");
  const reviewer = identity("reviewer");
  let roster = createRoster(scope);
  for (const [member, peer, action] of [[author, reviewer, "send"], [reviewer, author, "observe"]]) {
    roster = updateRoster(roster, { kind: "join", member: {
      id: member.actor, instance: member.instance, role: "worker", generation: 1, visibility: "managed",
      permissions: [{ action, target: peer.actor, generation: 1 }],
    } }, { scope, revision: roster.revision, admin: true, nowMs: roster.revision + 1 });
  }
  const writer = openContext(db, space, () => ({ identity: author, space, roster, purpose: "work", write: true, authorized: true }));
  writer.write("draft", 0, { kind: "memory", value: "private reasoning", visibility: "private" });
  const visibility = { readers: [reviewer], purposes: ["review"] };
  let previous;
  return candidates => {
    const ref = writer.write("changes", previous?.revision ?? 0, { value: candidates, kind: "artifact", visibility });
    const view = openContext(db, space, () => ({ identity: reviewer, space, roster, authorized: true, purpose: "review",
      visible: [ref] }));
    const select = item => view.select({ purpose: "review", refs: [item], maxBytes: 8192 });
    assert.equal(view.read("draft"), undefined);
    if (previous) assert.throws(() => select(previous), { code: "denied" });
    previous = ref;
    const packet = select(ref);
    assert.deepEqual(packet.omitted, []);
    assert.equal(packet.items.length, 1);
    return packet.items[0].value;
  };
}

async function edit(t, env, steps, spaces) {
  const team = steps.map(step => {
    const child = fork(agent, ["edit"], { env: env.processEnv, execArgv: [], timeout: 15000 });
    const exit = once(child, "exit");
    const ready = Promise.race([once(child, "message").then(([message]) => message),
      exit.then(() => { throw new Error("Editor exited before claiming its item"); })]);
    t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL"); });
    child.send({ step, directory: spaces[step.item].directory, file: env.file, journal: env.journal });
    return { child, exit, ready };
  });
  const active = await Promise.all(team.map(item => item.ready));
  assert.equal(new Set(active.map(info => info.pid)).size, steps.length);
  assert.deepEqual(active.map(info => info.item), steps.map(step => step.item));
  assert.deepEqual(env.flows.read(env.run).inflight, steps);
  for (const { child } of team) child.send("edit");
  for (const { exit } of team) assert.deepEqual(await exit, [0, null]);
}

for (const trial of ["control", "lost-1", "lost-2", "lost-3"]) {
  test("G5 " + trial + " publishes the approved rework once and preserves the competing branch", { timeout: 45000 }, async t => {
    const env = setup(t);
    const { repository, root, base, run, db, flows, board, spaces, file, journal } = env;
    const packet = reviewContext(db, run);
    const work = Object.fromEntries(definition.states.edit.items.map(item =>
      [item, spaces.prepare(item, { id: item, base })]));
    assert.notEqual(work.linear.directory, work.sorted.directory);
    const review = () => {
      const state = flows.read(run);
      const [step] = state.pending;
      assert.equal(step.state, "review");
      const proposals = Object.fromEntries(Object.entries(work).map(([owner, space]) => {
        const preview = spaces.preview(owner, space, target);
        assert.equal(preview.revision, state.outputs.edit[owner].revision);
        assert.equal(preview.status, "ready");
        return [owner, preview];
      }));
      const identity = actor("reviewer");
      const ticket = flows.claim(step, identity);
      const result = spawnSync(process.execPath, [agent, "review"], {
        env: env.processEnv, input: JSON.stringify({ repository, proposals: packet(proposals), journal }),
        encoding: "utf8", timeout: 5000,
      });
      assert.equal(result.status, 0, result.stderr);
      const findings = JSON.parse(result.stdout);
      const redo = Object.keys(findings).filter(name => findings[name].length > 0);
      const response = redo.length ? { ending: { outcome: "revise" }, redo, output: findings } :
        { ending: { outcome: "passed" }, output: proposals };
      assert.equal(flows.complete(ticket, response, identity), "applied");
      assert.equal(flows.complete(ticket, response, identity), "duplicate");
      return { findings, proposals };
    };

    await edit(t, env, flows.read(run).pending, work);
    const prior = review();
    assert.deepEqual(prior.findings, { linear: ["stable"], sorted: [] });
    const redo = flows.read(run).pending;
    assert.deepEqual(redo.map(item => [item.item, item.visit]), [["linear", 2]]);
    await edit(t, env, redo, work);
    const checked = review();
    assert.deepEqual(checked.findings, { linear: [], sorted: [] });
    assert.deepEqual(checked.proposals.sorted, prior.proposals.sorted);
    const selected = checked.proposals.linear;
    assert.notEqual(selected.revision, prior.proposals.linear.revision);
    assert.equal(git(work.linear.directory, "rev-parse", "HEAD^"), prior.proposals.linear.revision);
    const [gate] = flows.read(run).pending;
    assert.equal(gate.state, "approval");
    assert.throws(() => flows.claim(gate, actor("reviewer")), /Unauthorized/);
    const decision = spawnSync(process.execPath, [agent, "approval"], {
      env: env.processEnv, input: JSON.stringify({ file, step: gate, journal, version: selected.version }),
      encoding: "utf8", timeout: 5000,
    });
    assert.equal(decision.status, 0, decision.stderr);
    const approval = flows.read(run).outputs.approval.approval;
    assert.equal(approval.actor, "ci-approver");
    assert.equal(approval.version, selected.version);
    assert.throws(() => spaces.apply(work.linear, prior.proposals.linear,
      { ...approval, id: "superseded", version: prior.proposals.linear.version }), { code: "stale" });
    assert.throws(() => spaces.apply(work.sorted, checked.proposals.sorted, approval), { code: "denied" });
    assert.equal(git(repository, "rev-parse", target), base);
    const [step] = flows.read(run).pending;
    assert.equal(step.state, "publish");
    assert.equal(board.take("72", coordinator), undefined);
    db.close();
    spaces.close();

    const effect = spawnSync(process.execPath, [agent, "publish"], {
      env: env.processEnv, input: JSON.stringify({ repository, root, file, step, space: work.linear, journal, trial }),
      encoding: "utf8", timeout: 10000,
    });
    if (trial === "control") assert.equal(effect.status, 0, effect.stderr);
    else assert.equal(effect.signal, "SIGKILL", effect.stderr);
    const after = env.open();
    const publisher = actor("publisher");
    const revision = git(repository, "rev-parse", target);
    assert.equal(git(repository, "rev-parse", target + "^2"), selected.revision);
    assert.equal(git(repository, "rev-parse", target + "^1"), base);
    assert.equal(git(repository, "rev-parse", "main"), base);
    assert.equal(git(repository, "rev-parse", target + "^{tree}"), selected.tree);
    assert.equal(after.flows.claim(step, publisher), undefined);
    const receipt = after.spaces.apply(work.linear, selected, approval);
    assert.equal(receipt.revision, revision);
    assert.equal(receipt.decision, approval.id);
    if (trial !== "control") {
      assert.equal(after.flows.read(run).status, "active");
      const outstanding = after.flows.lookup(step, publisher);
      assert.deepEqual(outstanding.step, step);
      after.flows.complete(outstanding, { ending: { outcome: "applied" }, output: receipt }, publisher);
    }
    assert.deepEqual(after.flows.read(run).outputs.publish.publish, receipt);
    assert.equal(git(repository, "rev-parse", target), revision);
    assert.equal(git(repository, "rev-list", "--first-parent", "--count", base + ".." + target), "1");
    const conflict = after.spaces.preview("sorted", work.sorted, target);
    assert.equal(conflict.status, "conflict");
    assert.deepEqual(conflict.paths, ["queue.mjs"]);
    assert.equal(git(work.sorted.directory, "rev-parse", "HEAD"), prior.proposals.sorted.revision);
    assert.equal(git(work.sorted.directory, "status", "--porcelain"), "");
    assert.equal(after.board.finish("72", run, coordinator), "done");
    const write = after.board.take("72", coordinator);
    assert.equal(write.run, run);
    assert.equal(write.kind, "status");
    const inbox = join(env.dir, "status.json");
    const delivered = spawnSync(process.execPath, [agent, "status"], {
      env: env.processEnv, input: JSON.stringify({ file: inbox, write, receipt, repository }), encoding: "utf8", timeout: 5000,
    });
    assert.equal(delivered.status, 0, delivered.stderr);
    assert.equal(after.board.record(write, "unknown", coordinator), "unknown");
    const reopened = env.open();
    assert.equal(reopened.board.take("72", coordinator), undefined);
    assert.deepEqual(reopened.board.outstanding("72", coordinator), write);
    const arrival = JSON.parse(readFileSync(inbox, "utf8"));
    assert.deepEqual(arrival, write);
    assert.equal(reopened.board.record(arrival, "accepted", coordinator), "accepted");
    assert.equal(reopened.board.record(write, "accepted", coordinator), "duplicate");
    assert.equal(reopened.board.take("72", coordinator), undefined);
    const events = readFileSync(journal, "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(events.map(event => event.phase).sort(),
      ["ci-approval", "edit:linear", "edit:linear", "edit:sorted", "publish", "review", "review"]);
    assert.equal(events.at(-1).revision, revision);
    t.diagnostic(JSON.stringify({ trial, controlledApproval: approval.actor, approvalSource: "automation", events, receipt,
      interruption: effect.signal, conflict: conflict.paths, board: arrival.id }));
  });
}
