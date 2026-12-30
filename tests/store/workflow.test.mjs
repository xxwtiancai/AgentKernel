import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openFlows, transaction } from "agentkernel-scheduler/sqlite";

const done = { terminal: "done" };
const failed = { terminal: "failed" };
const workflow = {
  id: "ship", version: "v1", initial: "implement",
  states: {
    implement: { id: "implement", worker: "editor", items: ["code", "tests"], maxLoops: 2,
      on: { ready: { next: "review" } }, onError: failed },
    review: { id: "review", worker: "reviewer", on: { approve: { next: "human" }, revise: { next: "implement" } } },
    human: { id: "human", worker: "owner", approval: true, on: { approve: done, reject: failed } },
  },
};
const actor = (principal, instance = principal) => ({ principal, instance, generation: 1, authorized: true });
const ready = value => ({ ending: { outcome: "ready" }, output: value });
const decide = outcome => ({ ending: { outcome } });
const input = { id: "r", workflow: "ship", version: "v1", input: { issue: "a" } };

function setup(t, spec = workflow) {
  const dir = mkdtempSync(join(tmpdir(), "flow-"));
  const path = join(dir, "task.db");
  let db;
  function open(options) {
    db?.close();
    db = new DatabaseSync(path);
    return openFlows(db, "org", options);
  }
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const app = open();
  app.define(spec);
  app.start(input);
  return { app, db, path, dir, open };
}

test("M13.5 parallel values stay staged, then a review can return just one item across a version change", t => {
  const { app, open } = setup(t);
  const editor = actor("editor"), reviewer = actor("reviewer");
  const [first, second] = app.read("r").pending;
  const a = app.claim(first, editor), b = app.claim(second, editor);
  assert.notEqual(a.key, b.key);
  assert.equal(app.claim(first, editor), undefined);
  assert.equal(app.complete(a, ready("patch-1"), editor), "applied");
  assert.equal(app.complete(a, ready("patch-1"), editor), "duplicate");
  assert.throws(() => app.complete(a, ready("changed"), editor));
  assert.deepEqual(app.read("r").outputs, {});
  const next = open();
  next.define({ ...workflow, version: "v2", initial: "human" });
  assert.throws(() => next.define({ ...workflow, initial: "human" }));
  assert.throws(() => next.start({ ...input, version: "v2" }));
  assert.equal(next.start(input), "duplicate");
  assert.equal(next.complete(b, ready("tests-1"), editor), "applied");
  const old = next.read("r");
  assert.equal(old.version, "v1");
  assert.deepEqual(old.outputs.implement, { code: "patch-1", tests: "tests-1" });
  assert.throws(() => next.claim(old.pending[0], editor));
  const review = next.claim(old.pending[0], reviewer);
  assert.throws(() => next.complete(review, { ...decide("revise"), redo: ["elsewhere"] }, reviewer));
  assert.equal(next.complete(review, { ...decide("revise"), redo: ["code"] }, reviewer), "applied");
  const returned = next.read("r");
  assert.deepEqual(returned.pending.map(item => [item.item, item.visit]), [["code", 2]]);
  assert.equal(next.claim(first, editor), undefined);
  const fix = next.claim(returned.pending[0], editor);
  assert.notEqual(a.key, fix.key);
  next.complete(fix, ready("patch-2"), editor);
  assert.deepEqual(next.read("r").outputs.implement, { code: "patch-2", tests: "tests-1" });
  const approved = next.claim(next.read("r").pending[0], reviewer);
  next.complete(approved, decide("approve"), reviewer);
  const gate = next.read("r").pending[0];
  const human = { ...actor("owner"), human: true };
  assert.throws(() => next.claim(gate, actor("owner")));
  const sign = next.claim(gate, human);
  assert.throws(() => next.complete(sign, decide("approve"), { ...human, generation: 2 }));
  assert.throws(() => next.complete(sign, decide("approve"), actor("owner")));
  next.complete(sign, decide("approve"), human);
  assert.equal(next.read("r").status, "done");
});

test("M13.2 a technical failure cannot cross an outcome wildcard or publish another branch", t => {
  const spec = structuredClone(workflow);
  spec.states.implement.on = { "*": done };
  const { app } = setup(t, spec);
  const editor = actor("editor");
  const [a, b] = app.read("r").pending.map(item => app.claim(item, editor));
  app.complete(a, ready("private"), editor);
  app.complete(b, { ending: { engineResult: "error" } }, editor);
  assert.equal(app.read("r").status, "failed");
  assert.deepEqual(app.read("r").outputs, {});
});

test("M13.1 outer rollback hides an entire turn, and an unknown claim cannot be dispatched twice", t => {
  const { app, db, open } = setup(t);
  const first = app.read("r").pending[0];
  const editor = actor("editor");
  assert.throws(() => transaction(db, () => {
    app.start({ ...input, id: "other" });
    throw new Error("abort");
  }), /abort/);
  assert.throws(() => app.read("other"));
  assert.throws(() => transaction(db, () => app.claim(first, editor)));
  const ticket = app.claim(first, editor);
  const restored = open();
  assert.equal(restored.claim(first, editor), undefined);
  assert.equal(restored.read("r").inflight.length, 1);
  assert.throws(() => restored.complete(ticket, ready(1), actor("editor", "new")));
  assert.throws(() => restored.complete({ ...ticket, key: "forged" }, ready(1), editor));
  assert.equal(restored.complete(ticket, ready(1), editor), "applied");
});

test("M13.5 only the correct worker can settle a claim left by a killed process", t => {
  const { app, path, dir } = setup(t);
  const receipt = join(dir, "writer.json");
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { openFlows } from "agentkernel-scheduler/sqlite";
    import { DatabaseSync } from "node:sqlite";
    import { writeFileSync } from "node:fs";
    const app = openFlows(new DatabaseSync(process.argv[1]), "org");
    const item = app.read("r").pending[0];
    const ticket = app.claim(item, JSON.parse(process.argv[3]));
    writeFileSync(process.argv[2], JSON.stringify(ticket), { flag:"wx", flush:true });
    process.kill(process.pid, "SIGKILL");
  `, path, receipt, JSON.stringify(actor("editor"))], { timeout: 5000, encoding: "utf8" });
  assert.equal(child.signal, "SIGKILL", child.stderr);
  const ticket = JSON.parse(readFileSync(receipt, "utf8"));
  assert.equal(app.read("r").pending.length, 1);
  assert.equal(app.claim(ticket.step, actor("editor")), undefined);
  assert.equal(app.complete(ticket, ready("confirmed"), actor("editor")), "applied");
});

test("M13.1 failed field validation never creates work or publishes a staged value", t => {
  const spec = structuredClone(workflow);
  spec.inputFields = { issue: "string" };
  spec.states.implement.resultFields = { revision: "string" };
  const { app } = setup(t, spec);
  assert.throws(() => app.start({ ...input, id: "missing", input: {} }));
  assert.throws(() => app.read("missing"));
  const worker = actor("editor");
  const first = app.claim(app.read("r").pending[0], worker);
  assert.throws(() => app.complete(first, ready({ revision: 4 }), worker));
  assert.equal(app.complete(first, ready({ revision: "sha" }), worker), "applied");
  const other = app.claim(app.read("r").pending[0], worker);
  assert.equal(app.cancel("r", "revoked"), "applied");
  assert.equal(app.cancel("r", "revoked"), "duplicate");
  assert.throws(() => app.cancel("r", "different"));
  assert.throws(() => app.complete(other, ready({ revision: "stale" }), worker));
  assert.deepEqual(app.read("r").outputs, {});
  assert.deepEqual(app.read("r").pending, []);
  assert.equal(app.read("r").inflight.length, 1);
});

test("M13.5 rejected and conflicting reports remain terminal without publishing staged values", t => {
  const { app } = setup(t);
  const editor = actor("editor");
  const [one, two] = app.read("r").pending.map(item => app.claim(item, editor));
  app.complete(one, ready("hidden"), editor);
  const other = { ending: { outcome: "reject" }, output: "private" };
  assert.equal(app.complete(two, other, editor), "applied");
  assert.equal(app.complete(two, other, editor), "duplicate");
  assert.equal(app.read("r").status, "failed");
  assert.deepEqual(app.read("r").outputs, {});
  assert.deepEqual(app.read("r").inflight, []);
  app.define({ ...workflow, initial: "human", version: "v2" });
  app.start({ ...input, version: "v2", id: "reject" });
  const witness = { ...actor("owner"), human: true };
  const gate = app.claim(app.read("reject").pending[0], witness);
  app.complete(gate, other, witness);
  assert.equal(app.read("reject").status, "failed");
  assert.deepEqual(app.read("reject").outputs, {});
});

test("M13.1 a return limit takes precedence over requested item rework", t => {
  const spec = structuredClone(workflow);
  spec.states.implement.onMaxLoopsExceeded = { terminal: "cancelled", reason: "review limit" };
  const { app, open } = setup(t, spec);
  const editor = actor("editor"), reviewer = actor("reviewer");
  for (let i = 1; i <= 2; i++) {
    for (const step of app.read("r").pending) app.complete(app.claim(step, editor), ready(step.item + i), editor);
    const ticket = app.claim(app.read("r").pending[0], reviewer);
    app.complete(ticket, { ...decide("revise"), redo: ["code"] }, reviewer);
  }
  const restored = open();
  assert.equal(restored.read("r").status, "cancelled");
  assert.equal(restored.read("r").reason, "review limit");
  const cycle = structuredClone(spec);
  delete cycle.states.implement.maxLoops;
  assert.throws(() => restored.define({ ...cycle, version: "unbounded" }), /cycle/i);
});

test("F03 a lost claim return is recoverable without authorizing blind redelivery", t => {
  const { app, open } = setup(t);
  const step = app.read("r").pending[0];
  const editor = actor("editor");
  const original = app.claim(step, editor);
  const restored = open();
  assert.throws(() => restored.lookup(step, actor("editor", "reinstalled")));
  assert.deepEqual(restored.lookup(step, editor), original);
  assert.equal(restored.claim(step, editor), undefined);
  assert.equal(restored.reconcile(original, "unknown", editor), "held");
  assert.throws(() => restored.reconcile(original, "not-started", { ...editor, authorized: false }));
  assert.equal(restored.claim(step, editor), undefined);
  assert.throws(() => restored.reconcile(original, "not-started", editor), /Unverified/);
  const checked = open({ verifyNonexecution: ticket => ticket.key === original.key });
  assert.equal(checked.reconcile(original, "not-started", editor), "released");
  const fresh = checked.claim(step, editor);
  assert.notEqual(original.key, fresh.key);
  assert.throws(() => checked.complete(original, ready("old"), editor));
  const receipt = checked.lookup(step, editor);
  assert.equal(checked.complete(receipt, ready("confirmed"), editor), "applied");
  assert.equal(checked.complete(receipt, ready("confirmed"), editor), "duplicate");
  assert.equal(checked.lookup(step, editor), undefined);
});

test("F10 a restored workflow behind the live writer position cannot issue a second claim", t => {
  const { db, dir } = setup(t);
  let head = { generation: 1, revision: 0 };
  const options = { authority: () => head };
  const live = openFlows(db, "protected", options);
  live.define(workflow);
  live.start(input);
  const backup = join(dir, "previous.db");
  db.prepare("VACUUM INTO ?").run(backup);
  const step = live.read("r").pending[0];
  assert.ok(live.claim(step, actor("editor")));
  head = live.watermark();
  const stale = new DatabaseSync(backup);
  try {
    assert.throws(() => openFlows(stale, "protected", options), { code: "stale" });
    assert.throws(() => openFlows(stale, "protected"), { code: "stale" });
    head = { ...head, generation: 2 };
    assert.throws(() => live.claim(step, actor("editor")), { code: "stale" });
    const newWriter = openFlows(db, "protected", options);
    assert.equal(newWriter.claim(step, actor("editor")), undefined);
  } finally {
    stale.close();
  }
});

test("F03 the caller can recover when its claim process exits without returning a ticket", t => {
  const { app, path, open, db } = setup(t);
  const [step] = app.read("r").pending;
  const worker = actor("editor");
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    import { openFlows } from "agentkernel-scheduler/sqlite";
    const store = openFlows(new DatabaseSync(process.argv[1]), "org");
    if (!store.claim(JSON.parse(process.argv[2]), JSON.parse(process.argv[3]))) process.exit(2);
    process.kill(process.pid, "SIGKILL");
  `, path, JSON.stringify(step), JSON.stringify(worker)], { encoding: "utf8", timeout: 5000 });
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(child.stdout, "");
  db.exec("CREATE TABLE accepted(operation TEXT PRIMARY KEY)");
  const observer = new DatabaseSync(path);
  t.after(() => observer.close());
  const recovered = open({ verifyNonexecution: value => child.signal === "SIGKILL" &&
    !observer.prepare("SELECT 1 FROM accepted WHERE operation=?").get(value.key) });
  const ticket = recovered.lookup(step, worker);
  assert.equal(recovered.reconcile(ticket, "unknown", worker), "held");
  assert.equal(recovered.claim(step, worker), undefined);
  assert.equal(recovered.reconcile(ticket, "not-started", worker), "released");
  assert.notEqual(recovered.claim(step, worker).key, ticket.key);
});

test("M13 a limit that redirects back into an unlimited path is not a bound", t => {
  const { app } = setup(t);
  const def = {
    id: "broken", version: "v1", initial: "a", states: {
      a: { id: "a", worker: "one", on: { more: { next: "b" } } },
      b: { id: "b", worker: "two", maxLoops: 1, on: { back: { next: "a" } },
        onMaxLoopsExceeded: { next: "a" } },
    },
  };
  assert.throws(() => app.define(def), /cycle/i);
  def.states.b.onMaxLoopsExceeded = { terminal: "failed" };
  assert.equal(app.define(def), "applied");
});
