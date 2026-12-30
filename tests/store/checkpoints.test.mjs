import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openCheckpoints, openFlows, transaction } from "agentkernel-scheduler/sqlite";

const child = new URL("./checkpoints-child.mjs", import.meta.url);
const actor = { principal: "editor", instance: "writer", generation: 1, authorized: true };
const pathFor = (item, visit = 1) => [
  { state: "chapters", visit, item },
  { state: "review", visit: 1, item: "a/b" },
];
const publish = { id: "publish", type: "boolean" };
const note = { id: "note", type: "string" };
const parallel = {
  version: "1", outcome: "ready", channels: { pages: "collect" },
  branches: [{ path: pathFor("a") }, { path: pathFor("b") }],
};
const questions = {
  ...parallel, branches: [
    { path: pathFor("a"), interrupts: [publish, note] },
    { path: pathFor("a", 2), interrupts: [publish] },
  ],
};

function setup(t, plan = parallel, options, resultFields) {
  const dir = mkdtempSync(join(tmpdir(), "checkpoints-"));
  const file = join(dir, "flow.sqlite");
  const connections = [];
  t.after(() => {
    for (const db of connections) if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function connect(source = file) {
    const db = new DatabaseSync(source);
    connections.push(db);
    db.exec("PRAGMA busy_timeout=5000");
    return db;
  }
  const db = connect();
  db.exec("CREATE TABLE intents(k TEXT, value TEXT) STRICT");
  const flow = openFlows(db, "editorial", options);
  const spec = { id: "book", version: "1", initial: "compile", states: {
    compile: { id: "compile", worker: "editor", on: { ready: { next: "check" } } },
    check: { id: "check", worker: "editor", on: { redo: { next: "compile" } }, maxLoops: 2 },
  } };
  if (resultFields) spec.states.compile.resultFields = resultFields;
  flow.define(spec);
  flow.start({ id: "run", workflow: "book", version: "1", input: {} });
  const ticket = flow.claim(flow.read("run").pending[0], actor);
  const open = (connection = db, claim = ticket, current = () => actor, definition = plan) =>
    openCheckpoints(connection, "editorial", options).attach(claim, definition, current);
  const intents = connection =>
    connection.prepare("SELECT value FROM intents ORDER BY rowid").all().map(row => row.value);
  const payload = JSON.stringify({ actor, ticket, plan });
  return { dir, db, file, flow, ticket, open, connect, intents, payload, spec };
}

test("P52.R M13.5 killed mid-sibling write, replay retains only committed branch effects", t => {
  const { file, db, connect, payload, open, intents, ticket } = setup(t);
  const [first, second] = open().read().ready;
  db.close();
  const result = spawnSync(process.execPath, [fileURLToPath(child), "crash", file, payload], { encoding: "utf8" });
  assert.equal(result.signal, "SIGKILL", result.stderr);
  const recovered = connect();
  const flow = openFlows(recovered, "editorial");
  assert.deepEqual(flow.lookup(ticket.step, actor), ticket);
  const stage = open(recovered);
  assert.deepEqual(stage.read().ready, [second]);
  assert.deepEqual(stage.read().staged, [first.path]);
  assert.deepEqual(flow.read("run").outputs, {});
  assert.deepEqual(intents(recovered), ["first"]);
  assert.equal(stage.record(first, () => assert.fail("replayed a committed branch")), "duplicate");
  assert.throws(() => stage.finish());
  assert.throws(() => stage.record(second, ({ key }) => {
    assert.equal(key, second.key);
    recovered.prepare("INSERT INTO intents VALUES (?,?)").run(key, "failed");
    throw new RangeError("worker failed");
  }), RangeError);
  assert.deepEqual(intents(recovered), ["first"]);
  stage.record(second, ({ key }) => {
    recovered.prepare("INSERT INTO intents VALUES (?,?)").run(key, "second");
    return { pages: "B" };
  });
  assert.equal(stage.finish(), "applied");
  assert.equal(open(recovered).finish(), "duplicate");
  assert.deepEqual(flow.read("run").outputs.compile.compile, { pages: ["A", "B"] });
  assert.deepEqual(intents(recovered), ["first", "second"]);
});

test("P52.E02 P52.E03 P57.E03 strict nested interrupt identity, order and first answer survive reopen", t => {
  const { db, open, connect, flow, spec, intents } = setup(t, questions);
  const stage = open();
  const [one, two] = stage.read().ready;
  for (const work of [two, one]) {
    stage.record(work, ({ key, next }) => {
      assert.deepEqual(next, publish);
      db.prepare("INSERT INTO intents VALUES (?,?)").run(key, "requested");
      return "publish?";
    });
  }
  const snapshot = stage.read();
  const [a, b] = snapshot.waiting;
  assert.notEqual(a.key, b.key);
  assert.equal(snapshot.ready.length, 0);
  const mark = flow.watermark();
  for (const invalid of [{ id: "missing" }, { id: "note" }, { key: a.key }, { path: a.path }, { value: 0 }]) {
    assert.throws(() => stage.resume([{ ...a, value: false }, { ...b, value: true, ...invalid }]));
    assert.deepEqual(stage.read(), snapshot);
    assert.deepEqual(flow.watermark(), mark);
    assert.deepEqual(flow.read("run").outputs, {});
  }
  assert.equal(stage.resume([{ ...a, value: false }]), "applied");
  assert.equal(stage.resume([{ ...a, value: false }]), "duplicate");
  assert.throws(() => stage.resume([{ ...a, value: true }]));
  assert.deepEqual(stage.read().waiting, [b]);
  flow.define({ ...spec, version: "2" });
  db.close();
  const fresh = connect();
  const swapped = structuredClone(questions);
  swapped.branches[0].interrupts.reverse();
  for (const bad of [swapped, { ...questions, version: "2" }]) {
    assert.throws(() => open(fresh, undefined, undefined, bad));
  }
  const again = open(fresh);
  assert.equal(again.record(one, () => assert.fail("repeated first write")), "duplicate");
  assert.deepEqual(intents(fresh), ["requested", "requested"]);
  const [followUp] = again.read().ready;
  assert.deepEqual(followUp.path, a.path);
  assert.notEqual(followUp.key, a.key);
  again.record(followUp, ({ history, next }) => {
    assert.equal(history[0].value, false);
    assert.deepEqual(next, note);
    return "why?";
  });
  const [reason] = again.read().waiting;
  assert.equal(reason.id, "note");
  assert.throws(() => again.resume([{ ...reason, key: a.key, value: "no" }]));
  assert.equal(again.resume([{ ...b, value: true }, { ...reason, value: "later" }]), "applied");
  for (const work of again.read().ready.reverse()) {
    again.record(work, ({ history }) => ({ pages: history.map(entry => entry.value) }));
  }
  again.finish();
  assert.deepEqual(openFlows(fresh, "editorial").read("run").outputs.compile.compile,
    { pages: [[false, "later"], [true]] });
});

test("P57.R two processes observe one suspended item, one resume opens the next segment", async t => {
  const plan = { ...questions, channels: { approved: "single" }, branches: [questions.branches[1]] };
  const { open, file, db, payload, intents } = setup(t, plan);
  const stage = open();
  stage.record(stage.read().ready[0], () => "publish?");
  const competitors = [1, 2].map(() => fork(child, ["race", file, payload]));
  t.after(() => { for (const proc of competitors) if (proc.exitCode === null) proc.kill(); });
  const exits = competitors.map(p => once(p, "exit"));
  const receive = async proc => {
    const [message, handle] = await once(proc, "message");
    assert.equal(handle, undefined);
    return message;
  };
  const offered = await Promise.all(competitors.map(receive));
  assert.deepEqual(offered, [stage.read().waiting[0], stage.read().waiting[0]]);
  const results = competitors.map(receive);
  for (const proc of competitors) proc.send("resume");
  assert.deepEqual((await Promise.all(results)).sort(), ["applied", "duplicate"]);
  assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
  assert.deepEqual(intents(db), ["answered"]);
  assert.equal(stage.finish(), "applied");
});

test("P52.S P52.C P52.E01 P52.U02 a named barrier publishes once, in definition order and only on finish", t => {
  const plan = { ...parallel, channels: { pages: "collect", owner: "single" } };
  const { flow, db, open, intents } = setup(t, plan);
  const stage = open();
  const [a, b] = stage.read().ready;
  const same = () => ({ pages: "B", owner: "beta" });
  stage.record(b, same);
  assert.equal(stage.record(b, same), "duplicate");
  assert.throws(() => stage.record({ ...b, path: pathFor("other") }, same));
  assert.throws(() => stage.record({ ...b, path: a.path }, same));
  assert.throws(() => stage.finish());
  assert.deepEqual(flow.read("run").outputs, {});
  assert.throws(() => stage.record(a, ({ key }) => {
    db.prepare("INSERT INTO intents VALUES (?,?)").run(key, "conflict");
    return { pages: "A", owner: "alpha" };
  }));
  assert.deepEqual(intents(db), []);
  assert.throws(() => stage.record(a, () => ({ secret: "undeclared" })));
  assert.throws(() => stage.record(a, async () => ({})), TypeError);
  stage.record(a, () => ({ pages: "A" }));
  assert.deepEqual(flow.read("run").outputs, {});
  assert.throws(() => transaction(db, () => {
    stage.finish();
    throw new RangeError("abort publication");
  }), RangeError);
  assert.deepEqual(flow.read("run").outputs, {});
  stage.finish();
  assert.deepEqual(flow.read("run").outputs.compile.compile, { pages: ["A", "B"], owner: "beta" });
  const review = flow.claim(flow.read("run").pending[0], actor);
  flow.complete(review, { ending: { outcome: "redo" } }, actor);
  const loop = flow.claim(flow.read("run").pending[0], actor);
  assert.equal(loop.step.visit, 2);
  const second = open(db, loop);
  assert.throws(() => second.record(a, same));
  assert.equal(stage.finish(), "duplicate");
  assert.throws(() => second.finish());
  assert.equal(second.read().ready.length, 2);
  const [left, right] = second.read().ready;
  second.record(left, () => ({ pages: "draft" }));
  second.record(right, () => {
    const last = flow.read("run").outputs.compile.compile;
    return { pages: last.pages.join(""), owner: last.owner };
  });
  assert.deepEqual(flow.read("run").outputs.compile.compile.pages, ["A", "B"]);
  second.finish();
  assert.deepEqual(flow.read("run").outputs.compile.compile, { pages: ["draft", "AB"], owner: "beta" });
});

test("M13.5 cancellation, lost authority and stale restores cannot publish or renew a checkpoint", t => {
  let mark = { generation: 1, revision: 0 };
  const options = { authority: () => mark };
  const { file, dir, flow, open, db, connect, ticket, intents } = setup(t, parallel, options);
  let current = actor;
  const stage = open(db, ticket, () => current);
  const [a, b] = stage.read().ready;
  const stale = join(dir, "stale.sqlite");
  copyFileSync(file, stale);
  stage.record(a, () => ({ pages: "A" }));
  mark = flow.watermark();
  assert.throws(() => open(connect(stale)), { code: "stale" });
  current = { ...actor, authorized: false };
  let executions = 0;
  assert.throws(() => stage.record(b, () => { executions++; return { pages: "revoked" }; }));
  assert.equal(executions, 0);
  current = { ...actor, instance: "other" };
  assert.throws(() => stage.read());
  current = actor;
  assert.throws(() => stage.record(b, ({ key }) => {
    db.prepare("INSERT INTO intents VALUES (?,?)").run(key, "revoked");
    current = { ...actor, authorized: false };
    return { pages: "B" };
  }));
  assert.deepEqual(intents(db), []);
  current = actor;
  flow.cancel("run", "withdrawn");
  assert.throws(() => stage.record(b, () => ({ pages: "B" })));
  assert.throws(() => stage.finish());
  assert.deepEqual(flow.read("run").outputs, {});
});

test("M13.5 an unclaimed address, an ambiguous path or a foreign ticket cannot create a round", t => {
  const { flow, ticket, db, open } = setup(t);
  flow.start({ id: "pending", workflow: "book", version: "1", input: {} });
  const mark = flow.watermark();
  const unclaimed = flow.read("pending").pending[0];
  assert.throws(() => open(db, { step: unclaimed, unrelated: "missing-key" }));
  assert.throws(() => open(db, { step: unclaimed, key: ticket.key }));
  assert.throws(() => open(db, { ...ticket, key: "other" }));
  assert.throws(() => open(db, { ...ticket, step: { ...ticket.step, scope: "other" } }));
  for (const branches of [[parallel.branches[0], parallel.branches[0]], [{ path: [] }],
    [{ path: pathFor("a"), interrupts: [publish, publish] }]]) {
    assert.throws(() => open(db, ticket, () => actor, { ...parallel, branches }));
  }
  assert.deepEqual(flow.watermark(), mark);
  assert.equal(open().read().ready.length, 2);
});

test("M13.5 only checkpoint finish can settle an attached ticket, including after lookup on a second connection", t => {
  const verified = [];
  const options = { verifyNonexecution: claim => { verified.push(claim); return true; } };
  const { flow, open, ticket, connect } = setup(t, parallel, options);
  const stage = open();
  const other = openFlows(connect(), "editorial", options);
  const recovered = other.lookup(ticket.step, actor);
  assert.deepEqual(recovered, ticket);
  const report = { ending: { outcome: "ready" }, output: { pages: ["A", "B"] } };
  const [a, b] = stage.read().ready;
  function blocked() {
    const mark = flow.watermark();
    assert.equal(other.reconcile(recovered, "unknown", actor), "held");
    assert.throws(() => other.reconcile({ ...recovered, extra: true }, "not-started", actor));
    assert.deepEqual(verified, []);
    assert.throws(() => flow.complete(ticket, report, actor));
    assert.throws(() => other.complete({ ...recovered, extra: true }, report, actor, parallel));
    assert.throws(() => other.complete(recovered, { ending: { engineResult: "error" } }, actor));
    assert.deepEqual(flow.watermark(), mark);
    assert.deepEqual(flow.read("run").outputs, {});
    assert.deepEqual(flow.lookup(ticket.step, actor), ticket);
  }
  blocked();
  stage.record(a, () => ({ pages: "A" }));
  blocked();
  stage.record(b, () => ({ pages: "B" }));
  blocked();
  assert.equal(stage.finish(), "applied");
  assert.equal(open().finish(), "duplicate");
  assert.equal(other.complete(recovered, report, actor), "duplicate");
  assert.deepEqual(other.read("run").outputs.compile.compile, report.output);
  const independent = other.claim(other.read("run").pending[0], actor);
  assert.equal(other.reconcile(independent, "not-started", actor), "released");
  assert.deepEqual(verified, [independent]);
});

test("M13.5 attachment during host verification cannot escape the release transaction", t => {
  const options = { verifyNonexecution() { open(); return true; } };
  const { flow, open, ticket } = setup(t, parallel, options);
  const mark = flow.watermark();
  assert.throws(() => flow.reconcile(ticket, "not-started", actor));
  assert.deepEqual(flow.watermark(), mark);
  assert.deepEqual(flow.lookup(ticket.step, actor), ticket);
  assert.equal(flow.complete(ticket, { ending: { outcome: "ready" } }, actor), "applied");
});

test("M13.1 M13.5 typed results reject impossible plans and roll back only the invalid branch write", t => {
  const plan = { ...parallel, channels: { name: "single", score: "single" } };
  const { open, flow, ticket, db, connect, intents } =
    setup(t, plan, undefined, { name: "string", score: "number" });
  const mark = flow.watermark();
  for (const channels of [{ name: "single" }, { ...plan.channels, score: "collect" }]) {
    assert.throws(() => open(db, ticket, undefined, { ...plan, channels }), TypeError);
    assert.deepEqual(flow.watermark(), mark);
  }
  const stage = open();
  const [a, b] = stage.read().ready;
  const write = (connection, label, output) => ({ key }) => {
    connection.prepare("INSERT INTO intents VALUES (?,?)").run(key, label);
    return output;
  };
  assert.throws(() => stage.record(a, write(db, "bad-first", { score: "bad" })), TypeError);
  assert.deepEqual(intents(db), []);
  assert.deepEqual(stage.read().ready, [a, b]);
  stage.record(a, write(db, "first", { name: "report" }));
  const saved = flow.watermark();
  for (const output of [{ score: "bad" }, {}, { score: null }]) {
    assert.throws(() => stage.record(b, write(db, "bad-last", output)), TypeError);
    assert.deepEqual(intents(db), ["first"]);
    assert.deepEqual(flow.watermark(), saved);
  }
  const fresh = connect();
  const replay = open(fresh);
  assert.deepEqual(replay.read().ready, [b]);
  assert.equal(replay.record(a, write(fresh, "again", { name: "report" })), "duplicate");
  replay.record(b, write(fresh, "last", { score: 0 }));
  assert.equal(replay.finish(), "applied");
  assert.deepEqual(intents(db), ["first", "last"]);
  assert.deepEqual(flow.read("run").outputs.compile.compile, { name: "report", score: 0 });
});
