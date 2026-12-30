import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createRoster, updateRoster } from "agentkernel-scheduler/v2";
import { openContext, openForks, transaction } from "agentkernel-scheduler/sqlite";
import { openWorkspaces } from "agentkernel-scheduler/workspace";

const scope = "org";
const workspace = { id: "checkout", instance: "checkout-1" };
const isolated = { ...workspace, instance: "checkout-2" };
const project = { scope, id: "engineering" };
const other = { scope, id: "operations" };
const identity = actor => ({ scope, actor, instance: actor + "-1", generation: 1 });
const owner = identity("owner");
const node = (id, place = workspace) => ({ id, session: identity(id), workspace: place });
const root = node("lead");
const child = node("review");
const nested = node("notes", isolated);
const peer = node("peer");
const external = node("unrelated");
const blocker = node("blocker");
const hidden = node("hidden");
const denied = { code: "denied" };
const conflict = { code: "conflict" };
const input = (ref, blockedBy = []) => ({ ref, title: "Same title", blockedBy });

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-forks-"));
  const file = join(dir, "history.sqlite");
  const connections = [];
  t.after(() => {
    for (const db of connections) if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const refs = [root, child, nested, peer, external, blocker, hidden, node("replacement"), node("again")];
  let roster = createRoster(scope);
  function update(operation) {
    roster = updateRoster(roster, operation, {
      scope, admin: true, revision: roster.revision, nowMs: roster.revision + 1,
    });
  }
  function register(person, kind = "session") {
    const permissions = refs.flatMap(({ session }) => {
      const actions = ["delegate"];
      if (session.actor !== hidden.id) actions.push("observe");
      if (session.actor === nested.id) actions.push("send");
      return actions.map(action => ({ action, target: session.actor, generation: session.generation }));
    });
    update({ kind: "join", member: {
      id: person.actor, role: "developer", kind, visibility: "managed", permissions,
      instance: person.instance, generation: person.generation,
    } });
  }
  register(owner, "user");
  register(identity("admin"), "user");
  for (const ref of refs) register(ref.session);
  const policy = {
    workspaces: [workspace, isolated], projects: [project, other], idle: refs, authorized: true,
  };
  function open(person = owner, overrides = {}) {
    const db = new DatabaseSync(file);
    connections.push(db);
    const current = () => ({ ...policy, identity: person, roster, ...overrides });
    return { db, current, ...openForks(db, scope, current) };
  }
  return { open, policy, leave(person) { update({ kind: "leave", id: person.actor }); }, register };
}

test("P11.E04 the group survives a new session while the direct creator stays exact", t => {
  const { open } = setup(t);
  const a = open();
  a.create(input(root), project);
  assert.throws(() => a.fork(null, input(nested)), TypeError);
  assert.throws(() => a.fork(child, input(nested)), denied);
  assert.throws(() => a.fork({ ...root, workspace: isolated }, input(child)), conflict);
  assert.equal(a.fork(root, input(child)), "applied");
  assert.equal(a.fork(root, input(child)), "duplicate");
  assert.equal(a.fork(child, input(nested)), "applied");
  assert.throws(() => a.fork(root, input(nested)), conflict);
  assert.equal(a.read(nested.id).group, root.id);
  assert.deepEqual(a.read(nested.id).parent, child);
  const next = identity("replacement");
  assert.equal(a.reopen(child, next), "applied");
  assert.equal(a.reopen(child, next), "duplicate");
  a.db.close();

  const b = open();
  const renewed = { ...child, session: next };
  assert.deepEqual(b.read(child.id).ref, renewed);
  assert.deepEqual(b.read(nested.id).parent, child);
  assert.equal(b.read(nested.id).group, root.id);
  assert.deepEqual(open(nested.session).related("detail").map(x => x.ref), [renewed]);
  assert.throws(() => open(child.session).related("brief"), denied);
  assert.throws(() => b.fork(child, input(peer)), conflict);
  assert.throws(() => b.reopen(child, identity("again")), conflict);
  assert.throws(() => b.reopen(renewed, child.session), conflict);
  assert.equal(b.fork(renewed, input(peer)), "applied");
  assert.deepEqual(b.read(peer.id).parent, renewed);
});

test("P13.E03 relationship and observation both gate details, sending needs its own grant", t => {
  const { open, leave, register } = setup(t);
  const a = open();
  for (const ref of [root, external, blocker]) a.create(input(ref), project);
  a.fork(root, input(child, [blocker]));
  a.fork(root, input(peer));
  a.fork(root, input(hidden));
  a.fork(child, input(nested));

  const view = open(child.session);
  const expected = [
    { id: blocker.id, relation: "blocked-by" },
    { id: root.id, relation: "parent" },
    { id: nested.id, relation: "child" },
    { id: peer.id, relation: "sibling" },
  ];
  assert.deepEqual(view.related("brief"), expected);
  const details = view.related("detail");
  assert.deepEqual(details.map(({ id, relation }) => ({ id, relation })), expected);
  assert.deepEqual(details.map(x => x.canSend), [false, false, true, false]);
  assert.deepEqual(details[2].ref, nested);
  assert.equal(details[2].title, "Same title");
  assert.deepEqual(open(blocker.session).related("brief"), [{ id: child.id, relation: "blocks" }]);
  assert.throws(() => view.read(hidden.id), denied);
  assert.throws(() => view.read(external.id), denied);
  assert.throws(() => view.related("debug"), TypeError);
  assert.deepEqual(open(child.session, { workspaces: [workspace] }).related("brief"),
    expected.filter(x => x.id !== nested.id));
  assert.throws(() => open(child.session, { workspaces: [isolated] }).related("detail"), denied);
  assert.throws(() => open(child.session, { authorized: false }).related("brief"), denied);
  const cached = open(child.session, { roster: view.current().roster });
  leave(peer.session);
  register({ ...peer.session, generation: 2, instance: "new-peer" });
  assert.deepEqual(view.related("brief"), expected.slice(0, -1));
  assert.throws(() => cached.related("detail"), denied);
  assert.throws(() => open({ ...peer.session, instance: "new-peer", generation: 2 }).related("detail"), denied);
});

test("P10.U08 only the owner can move an idle, unarchived root and all children follow", t => {
  const { open, policy } = setup(t);
  const a = open();
  const b = open();
  const move = { kind: "move", project: other };
  a.create(input(root), project);
  assert.throws(() => open(child.session).create(input(peer), project), denied);
  assert.throws(() => a.create(input(peer), { ...project, scope: "outside" }), denied);
  const stale = b.read(root.id).revision;
  a.fork(root, input(child));
  const version = a.read(root.id).revision;
  assert.throws(() => b.change(root, stale, move), conflict);
  assert.throws(() => open(identity("admin")).change(root, version, move), denied);
  assert.throws(() => open(child.session).change(root, version, move), denied);
  assert.throws(() => a.change(root, version, { kind: "move", project: { ...other, scope: "elsewhere" } }), denied);
  assert.throws(() => a.change(child, version, move), denied);
  policy.idle = [root];
  assert.throws(() => a.change(root, version, move), conflict);
  policy.idle = [child];
  assert.throws(() => a.change(root, version, { kind: "archive" }), conflict);
  policy.idle = [root, child];
  const archived = a.change(root, version, { kind: "archive" });
  assert.equal(b.read(child.id).archived, true);
  assert.throws(() => b.change(root, archived, move), conflict);
  assert.throws(() => b.fork(child, input(nested)), conflict);
  assert.deepEqual(open(root.session).related("brief"), []);
  const restored = a.change(root, archived, { kind: "restore" });
  const moved = b.change(root, restored, move);
  assert.deepEqual(a.read(root.id).project, other);
  assert.deepEqual(a.read(child.id).project, other);
  assert.equal(a.read(child.id).revision, moved);
  assert.throws(() => open(owner, { projects: [project] }).read(child.id), denied);
  assert.throws(() => b.change(root, restored, { kind: "archive" }), conflict);
  b.change(root, moved, { kind: "move", project: null });
  assert.equal(a.read(child.id).project, null);
  assert.deepEqual(a.read(child.id).parent, root);
});

test("P11.E04 and M15.5 the child and its authorized history commit or roll back together", t => {
  const { open } = setup(t);
  const a = open();
  const space = { scope, kind: "run", id: "source" };
  const writer = openContext(a.db, space, () => ({
    ...a.current(), identity: root.session, space, purpose: "work", write: true,
  }));
  a.create(input(root), project);
  const allowed = writer.write("spec", 0, {
    kind: "instruction", value: "Review this revision",
    visibility: { readers: [nested.session], purposes: ["review"] },
  });
  const privateRef = writer.write("secret", 0, { kind: "memory", value: "private", visibility: "private" });
  const branch = ref => transaction(a.db, () => {
    a.fork(root, input(nested));
    writer.fork("review-1", nested.session, { refs: [ref], purpose: "review", maxBytes: 4096 });
  });
  assert.throws(() => branch(privateRef), denied);
  assert.throws(() => a.read(nested.id), denied);
  assert.deepEqual(open(root.session).related("detail"), []);
  branch(allowed);
  assert.deepEqual(a.read(nested.id).parent, root);
  const reader = openContext(a.db, space, () => ({
    ...a.current(), space, identity: nested.session, purpose: "review", visible: [allowed], fork: "review-1",
  }));
  assert.deepEqual(reader.snapshot("review-1").items.map(x => x.value), ["Review this revision"]);
});

test("P11.E04 and M11.1 a checkout stays isolated and survives a session archive", t => {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  const { open, policy } = setup(t);
  const dir = mkdtempSync(join(tmpdir(), "ak-fork-checkouts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repository = join(dir, "repository");
  const checkouts = join(dir, "checkouts");
  mkdirSync(repository);
  mkdirSync(checkouts, { mode: 0o700 });
  const git = (...args) => execFileSync("git", args, {
    cwd: repository, encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  }).trim();
  git("init", "-q", "-b", "main");
  writeFileSync(join(repository, "draft"), "base");
  git("add", "draft");
  git("-c", "user.name=CI", "-c", "user.email=ci@example.invalid", "commit", "-qm", "Initial draft");
  const base = git("rev-parse", "HEAD");
  const spaces = openWorkspaces({ repository, root: checkouts });
  try {
    const lead = spaces.prepare(root.session.actor, { id: "author", base });
    const review = spaces.prepare(child.session.actor, { id: "reviewer", base });
    const original = { ...root, workspace: lead };
    const branch = { ...child, workspace: review };
    policy.workspaces = [lead, review];
    policy.idle = [original, branch];
    const a = open();
    a.create(input(original), project);
    a.fork(original, input(branch));
    writeFileSync(join(review.directory, "draft"), "unsaved");
    const [visible] = open(root.session).related("detail");
    assert.deepEqual(visible.ref.workspace, { id: review.id, instance: review.instance });
    assert.doesNotMatch(JSON.stringify(visible), /directory|base/);
    const archived = a.change(original, a.read(root.id).revision, { kind: "archive" });
    a.change(original, archived, { kind: "restore" });
    assert.equal(readFileSync(join(lead.directory, "draft"), "utf8"), "base");
    assert.equal(readFileSync(join(review.directory, "draft"), "utf8"), "unsaved");
    policy.workspaces = [lead, { ...review, instance: "replaced" }];
    assert.deepEqual(open(root.session).related("detail"), []);
    assert.throws(() => a.read(child.id), denied);
  } finally {
    spaces.close();
  }
});
