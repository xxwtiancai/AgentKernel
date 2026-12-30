import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { fork } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openContext, transaction } from "agentkernel-scheduler/sqlite";
import { createRoster, updateRoster } from "agentkernel-scheduler/v2";

const project = { scope: "team", kind: "project", id: "docs" };
const author = { scope: project.scope, actor: "editor", generation: 1, instance: "editor-1" };
const reader = { ...author, actor: "reviewer", instance: "reviewer-1" };
const stranger = { ...author, actor: "guest", instance: "guest-1" };
const share = { readers: [reader], purposes: ["work", "review", "handoff"] };
const editable = { ...share, editors: [reader] };
const memory = (value, visibility = "private") => ({ value, visibility, kind: "memory" });
const message = (id, kind = "question") => ({ id, kind, run: "publish", task: "code", attempt: "first" });
const selection = (refs, purpose = "review", maxBytes = 10000) => ({ refs, purpose, maxBytes });
const fail = code => error => error.code === code;
const denied = fail("denied");
const conflict = fail("conflict");

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-context-"));
  const file = join(dir, "shared.sqlite");
  const log = join(dir, "observed.jsonl");
  const connections = [];
  t.after(() => {
    for (const db of connections) if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let roster = createRoster(project.scope);
  const update = input => {
    roster = updateRoster(roster, input, {
      revision: roster.revision, nowMs: roster.revision + 1, admin: true, scope: roster.scope,
    });
  };
  const joinMember = (identity, other) => update({ kind: "join", member: {
    id: identity.actor, instance: identity.instance, generation: identity.generation,
    role: "worker", visibility: "managed",
    permissions: other ? ["observe", "send"].map(action => ({
      target: other.actor, action, generation: other.generation,
    })) : [],
  } });
  joinMember(author, reader);
  joinMember(reader, author);
  joinMember(stranger);
  function open(identity = author, space = project, access = { purpose: "work", write: true }) {
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout=5000");
    connections.push(db);
    const current = () => ({ authorized: true, roster, space, identity, ...access });
    return { db, current, ...openContext(db, space, current) };
  }
  return { file, log, open, replace(identity) {
    update({ kind: "leave", id: identity.actor });
    const next = { ...identity, instance: identity.actor + "-2", generation: 2 };
    joinMember(next, identity.actor === reader.actor ? author : reader);
    return next;
  } };
}

test("M15.1 a reviewer receives the exact permitted versions, without unrelated history or private fields", t => {
  const { open } = setup(t);
  const a = open();
  const requirement = a.write("spec", 0, { ...memory("approved scope", share), kind: "instruction" });
  const artifact = a.write("file", 0, { ...memory({ ref: "diff/a", version: 7 }, share), kind: "artifact" });
  const other = a.write("other", 0, memory("hidden task", share));
  const secret = a.write("chat", 0, memory("hidden message"));
  const view = open(reader, project, { purpose: "review", visible: [artifact, requirement] });
  assert.throws(() => view.write("new", 0, memory("new")), denied);
  assert.throws(() => view.select(selection([other])), denied);
  assert.throws(() => view.select(selection([secret])), denied);
  assert.throws(() => view.select(selection([artifact], "work")), denied);
  assert.deepEqual(view.search("hidden", 10), []);
  assert.equal(view.read("chat"), undefined);
  const output = view.select(selection([requirement, artifact]));
  assert.deepEqual(output.items.map(item => item.value), ["approved scope", { ref: "diff/a", version: 7 }]);
  assert.doesNotMatch(JSON.stringify(output), /hidden|editor-1|reviewer-1/);
  a.write("file", 1, { ...memory("unapproved version", share), kind: "artifact" });
  assert.throws(() => view.select(selection([artifact])), denied);
  assert.equal(view.read("file"), undefined);
  assert.equal(open(stranger).read("spec"), undefined);
});

test("M15.2 budgeting retains distinct unanswered references even when their text cannot fit", t => {
  const { open } = setup(t);
  const writer = open();
  const pending = [message("Q1"), message("Q2"), message("out", "pending")];
  const first = writer.write("handoff", 0, { ...memory("summary", share), kind: "summary", messages: [message("old", "note")] });
  const second = writer.write("pending", 0, { ...memory("字".repeat(700), share), kind: "pending", messages: pending });
  const b = open(reader, project, { purpose: "handoff", visible: [first, second] });
  const snapshot = b.select(selection([first, second], "handoff", 1000));
  assert.deepEqual(snapshot.items.map(item => item.key), ["handoff"]);
  assert.deepEqual(snapshot.omitted, [second]);
  assert.deepEqual(snapshot.outstanding, pending);
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot)) <= 1000);
  assert.throws(() => b.select(selection([first, second], "handoff", 16)), fail("budget"));
  assert.throws(() => b.select(selection([first, first], "handoff")));
});

test("M15.3 scope isolation and optimistic revisions prevent stale replacement and deletion revival", t => {
  const { open } = setup(t);
  const a = open(), b = open(reader);
  const ref = a.write("status", 0, memory("draft", editable));
  assert.deepEqual(b.search("draft", 1), [ref]);
  assert.throws(() => b.write("status", 1, memory("leak", share)), denied);
  const otherSpace = { ...project, id: "unrelated" };
  const elsewhere = open(author, otherSpace);
  elsewhere.write("status", 0, memory("another"));
  assert.throws(() => elsewhere.select(selection([ref], "work")), denied);
  assert.equal(elsewhere.read("status").value, "another");
  assert.equal(b.write("status", 1, memory("reviewed", editable)).revision, 2);
  assert.throws(() => a.write("status", 1, memory("late", editable)), conflict);
  assert.equal(a.read("status").value, "reviewed");
  assert.throws(() => a.remove(ref), conflict);
  const deleted = a.remove({ ...ref, revision: 2 });
  assert.equal(deleted.revision, 3);
  assert.equal(b.read("status"), undefined);
  assert.deepEqual(a.search("reviewed", 1), []);
  assert.throws(() => a.write("status", 0, memory("stale")), conflict);
  assert.equal(a.write("status", 3, memory("fresh")).revision, 4);
  assert.equal(b.read("status"), undefined);
  assert.throws(() => open(reader, { ...project, kind: "user", id: author.actor }).read("status"), denied);
});

test("M15.3 concurrent readers of the same value cannot both publish a replacement", async t => {
  const { file, log, open } = setup(t);
  const a = open();
  a.write("shared", 0, memory("before", editable));
  const actors = [a.current(), open(reader).current()];
  const children = actors.map(() => fork(new URL("./context-child.mjs", import.meta.url), [], { timeout: 10000 }));
  t.after(() => { for (const c of children) if (c.exitCode === null && !c.signalCode) c.kill(); });
  const exits = children.map(c => once(c, "exit"));
  const ready = children.map((c, i) => Promise.race([
    once(c, "message").then(([observed]) => observed),
    exits[i].then(() => { throw new Error("Context writer did not reach barrier"); }),
  ]));
  for (const [i, c] of children.entries()) c.send({ file, log, binding: actors[i], entry: memory("new-" + i, editable) });
  assert.deepEqual(await Promise.all(ready), [1, 1]);
  children.forEach(c => c.send("commit"));
  assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
  const reads = readFileSync(log, "utf8").trim().split("\n").map(row => JSON.parse(row));
  assert.deepEqual(reads.map(r => r.status).sort(), ["applied", "conflict"]);
  const restored = open().read("shared");
  assert.equal(restored.revision, 2);
  assert.equal(restored.value, reads.find(r => r.status === "applied").value);
});

test("M15.4 independent output streams bind message, task, attempt, revision and ordered fragments", t => {
  const { open } = setup(t);
  const a = open();
  const text = { key: "review", message: message("m1", "result"), expected: 0, parts: 2, fields: { accepted: "boolean" } };
  const tool = { ...text, key: "tool", message: message("m2", "tool"), fields: { lines: "number" } };
  assert.equal(a.append(text, 2, "true}").outcome, "buffered");
  assert.equal(a.append(tool, 1, '{"lines":').outcome, "applied");
  assert.equal(a.append(text, 2, "true}").outcome, "duplicate");
  assert.throws(() => a.append(text, 2, "false}"), conflict);
  assert.throws(() => a.publish(text, share), fail("incomplete"));
  assert.equal(a.read("review"), undefined);
  const after = open();
  assert.deepEqual(after.partial(tool), { through: 1, text: '{"lines":' });
  assert.deepEqual(after.partial(text), { through: 0, text: "" });
  assert.equal(after.append(text, 1, '{"accepted":').applied, 2);
  assert.throws(() => after.publish({ ...text, fields: {} }, share));
  assert.throws(() => after.publish({ ...text, message: { ...text.message, attempt: "other" } }, share), fail("incomplete"));
  assert.equal(after.publish(text, share).revision, 1);
  assert.throws(() => after.append(text, 2, "false}"), conflict);
  after.append(tool, 2, '"three"}');
  assert.throws(() => after.publish(tool, share), TypeError);
  assert.equal(after.read("tool"), undefined);
  const correction = { ...tool, message: { ...tool.message, id: "m3" }, parts: 1 };
  after.append(correction, 1, '{"lines":3}');
  const output = after.publish(correction, share);
  assert.throws(() => after.publish(tool, share), conflict);
  const review = open(reader, project, { purpose: "review", visible: [output] });
  const result = review.select(selection([output]));
  assert.deepEqual(result.items[0].value, { lines: 3 });
  assert.deepEqual(result.items[0].messages, [correction.message]);
  assert.deepEqual(after.read("review").value, { accepted: true });
});

test("M15.5 an explicit fork preserves its source version and loses access on revocation", t => {
  const { open, replace } = setup(t);
  const a = open();
  const refs = [message("wait")];
  const shared = a.write("transfer", 0, { ...memory("first", share), messages: refs });
  const privateItem = a.write("message", 0, memory("private"));
  const restricted = a.write("restricted", 0, memory("one purpose", { readers: [reader], purposes: ["work"] }));
  assert.throws(() => a.write("approval", 0, { ...memory("yes", share), kind: "approval" }), TypeError);
  assert.throws(() => a.write("fake", 0, { ...memory("summary", share), approvedBy: "admin" }), TypeError);
  assert.throws(() => a.fork("priv", reader, selection([privateItem])), denied);
  assert.throws(() => a.fork("restricted", reader, selection([restricted])), denied);
  assert.throws(() => a.fork("bad", stranger, selection([shared])), denied);
  assert.throws(() => a.fork("same", author, selection([shared])), denied);
  assert.equal(a.fork("review-1", reader, selection([shared])), "applied");
  assert.equal(a.fork("review-1", reader, selection([shared])), "duplicate");
  const b = open(reader, project, { purpose: "review", visible: [shared] });
  assert.throws(() => transaction(a.db, () => {
    a.write("transfer", 1, memory("aborted", share));
    throw new Error("Host rollback");
  }), /Host rollback/);
  a.write("transfer", 1, memory("second", share));
  a.write("later", 0, memory("unrelated"));
  assert.equal(b.read("transfer"), undefined);
  assert.deepEqual(open(reader, project, { purpose: "review", visible: [shared] }).snapshot("review-1").items,
    [{ ...shared, value: "first", kind: "memory", messages: refs }]);
  assert.throws(() => open(stranger).snapshot("review-1"), denied);
  assert.throws(() => a.fork("review-1", reader, selection([{ ...shared, revision: 2 }])), conflict);
  assert.throws(() => b.write("transfer", 2, memory("replacement", share)), denied);
  const successor = replace(reader);
  assert.throws(() => b.snapshot("review-1"), denied);
  assert.throws(() => open(successor, project, { purpose: "review", visible: [shared] }).snapshot("review-1"), denied);
});

test("M15.5 revoking a reader on the head blocks copied history as well as live selection", t => {
  const { open } = setup(t);
  const a = open();
  const ref = a.write("gate", 0, memory("review", share));
  const b = open(reader, project, { purpose: "review", visible: [ref] });
  a.fork("old", reader, selection([ref]));
  assert.equal(b.snapshot("old").items[0].value, "review");
  a.write("gate", 1, memory("private again"));
  assert.throws(() => b.snapshot("old"), denied);
  assert.deepEqual(b.search("private", 5), []);
});

test("An older roster cannot restore a revoked observation after another writer sees the new generation", t => {
  const { open, replace } = setup(t);
  const a = open(), b = open(reader);
  a.write("visible", 0, memory("project context", editable));
  const old = b.current();
  const stale = openContext(b.db, project, () => old);
  assert.equal(stale.read("visible").value, "project context");
  replace(reader);
  a.write("unrelated", 0, memory("new authority"));
  assert.throws(() => stale.read("visible"), fail("stale"));
  assert.throws(() => stale.write("visible", 1, memory("overwritten", editable)), fail("stale"));
  assert.equal(a.read("visible").value, "project context");
});

test("A source byte limit survives a fork and cannot be enlarged by the recipient", t => {
  const { open } = setup(t);
  const a = open(author, project, { purpose: "work", write: true, maxBytes: 350 });
  const ref = a.write("spec", 0, memory("中".repeat(150), share));
  assert.equal(a.fork("small", reader, selection([ref])), "applied");
  const b = open(reader, project, { purpose: "review", visible: [ref], maxBytes: 800, fork: "small" });
  const view = b.snapshot("small");
  assert.deepEqual(view.items, []);
  assert.deepEqual(view.omitted, [ref]);
  assert.throws(() => b.read("spec"), denied);
  assert.throws(() => b.select(selection([ref])), denied);
  assert.throws(() => b.snapshot("other"), denied);
  const wrongRun = open(author, { scope: project.scope, kind: "run", id: "elsewhere" });
  assert.throws(() => wrongRun.write("pending", 0, { ...memory("item"), messages: [message("old")] }), denied);
  assert.throws(() => wrongRun.append({ key: "out", expected: 0, parts: 1, fields: { result: "string" },
    message: message("m", "result") }, 1, '{"result":"old"}'), denied);
});
