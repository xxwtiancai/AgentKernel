import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide } from "agentkernel-scheduler/v2";
import { openStore } from "agentkernel-scheduler/sqlite";
import { audit, checkStep, contract, minimize, schedule } from "./protocol.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const out = process.argv[2];
const host = "@host";
const json = value => JSON.stringify(value);
const hash = value => createHash("sha256").update(json(value)).digest("hex");
const frozen = JSON.parse(readFileSync(join(out, "inputs.json"), "utf8"));
assert.deepEqual(frozen.contract, contract);
assert.deepEqual(frozen.inputs.map(s => s.seed), contract.seeds);
const children = [fork(new URL("./receiver.mjs", import.meta.url)),
  fork(new URL("./process.mjs", import.meta.url)), fork(new URL("./process.mjs", import.meta.url))];
const [receiver, ...contenders] = children;

function request(child, value) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(new Error("Observer timed out")), 10000);
    const close = () => fail(new Error("Observer exited"));
    function cleanup() {
      clearTimeout(timer);
      child.off("message", receive);
      child.off("exit", close);
      child.off("error", fail);
    }
    function fail(error) { cleanup(); reject(error); }
    function receive(response) { cleanup(); resolve(response); }
    child.once("message", receive);
    child.once("error", fail);
    child.once("exit", close);
    child.send(value);
  });
}

const caps = { routes: [], lookup: true, dedup: false, cancel: true };
const targets = Object.fromEntries(["A", "B", "W", "X"].map(id => [id, {
  instance: id, state: "idle", caps: { ...caps, routes: ["A", "B"].includes(id) ? ["queue"] : [] },
}]));
const submit = (task, to, after = []) => ({ kind: "submit", task, to, lane: task, input: task, after });
const receipt = (action, evidence) => ({ kind: "receipt", action: action.id, evidence });
const report = ({ attempt, grant }, result) => ({ kind: "report", attempt, grant, result, outcome: "succeeded" });
const tick = { kind: "tick" };
const release = turn => ({ kind: "release", grant: turn.grant });

function payload(action, graph) {
  const { id, intent } = action;
  const { kind, target, task, attempt } = intent;
  const messages = (kind === "deliver" ? [intent.message] : intent.messageIds ?? []).map(key => {
    const m = graph.mail.find(entry => entry.id === key);
    assert.equal(m.to, target, "mail recipient");
    return { id: m.id, from: m.from, task: m.task, body: m.body };
  });
  const effect = [kind, task ?? messages[0]?.task ?? graph.attempts.find(a => a.id === attempt)?.task ?? "-",
    target, ...messages.map(m => m.body)].join("/");
  return { id, effect, intent, messages };
}

async function exercise(seed, rows, evidence) {
  const dir = mkdtempSync(join(tmpdir(), "c05-"));
  const scope = "run-" + seed;
  const path = join(dir, "kernel.db");
  const file = join(dir, "receiver.jsonl");
  const started = performance.now();
  let store = openStore(path, scope);
  const peer = openStore(path, scope);
  const expected = [];
  const events = [];
  let decisions = 0, capacity = 1, raced = false, holder = "A", epoch = 0;
  const facts = principal => ({ mode: "L2", principal, instance: principal, namespace: "c05",
    policy: "v1", authorized: true, generation: 1, capacity, targets, nowMs: decisions * contract.stepMs });
  const read = () => store.read().graph;
  const task = id => read().tasks.find(row => row.id === id);
  const externally = () => readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const event = (actor, id, fact) => ({ schema: 2, actor, id, scope, fact });
  function apply(command, effects = [], outcome = "applied") {
    const auth = facts(command.actor);
    assert.ok(++decisions <= contract.maxDecisions, "decision bound");
    const before = peer.read();
    const previous = json(before), input = json([command, auth]);
    const preview = decide(before, command, auth);
    assert.equal(json(before), previous, "state mutated in place");
    assert.equal(json([command, auth]), input, "command mutated in place");
    const actual = store.apply(command, auth, before.graph.revision);
    assert.deepEqual(actual, preview, "installed preview vs SQLite");
    const committed = peer.read();
    assert.deepEqual(committed, actual.next, "independent readback");
    if (outcome !== "applied") assert.equal(json(committed), previous, "rejected command changed domain");
    const granted = committed.graph.attempts.filter(turn => turn.grant).map(turn => turn.grant);
    assert.equal(new Set(granted).size, granted.length, "reused live grants");
    const planned = actual.actions.map(action => payload(action, committed.graph).effect);
    events.push({ command, outcome: actual.outcome, revision: committed.graph.revision, planned,
      capacity, grants: granted.length, time: auth.nowMs });
    checkStep(outcome, actual.outcome, effects, planned, granted.length, capacity);
    return actual.actions;
  }

  function reopen() {
    const before = store.read();
    store.close();
    store = openStore(path, scope);
    assert.deepEqual(store.read(), before, "lost state across reopen");
  }

  async function execute(action, wanted, race = false) {
    const graph = read();
    const auth = facts(host);
    assert.equal(peer.claim(action.id, { ...auth, authorized: false }), undefined, "unauthorized claim");
    let claims;
    if (race) {
      const revisions = await Promise.all(contenders.map(child =>
        request(child, { op: "read", path, scope, id: action.id, facts: auth })));
      assert.deepEqual(revisions, [graph.revision, graph.revision], "claim barrier");
      claims = await Promise.all(contenders.map(child => request(child, { op: "claim" })));
    } else claims = [store.claim(action.id, auth)];
    for (const claim of claims.filter(Boolean)) {
      const item = payload(claim, graph);
      assert.equal(await request(receiver, { file, payload: item }), action.id, "receiver acknowledgement");
      assert.equal(claim.state, "inflight", "claim state");
      assert.deepEqual(claim.intent, action.intent, "claim identity");
    }
    assert.equal(claims.filter(Boolean).length, 1, "one successful claim");
    assert.equal(peer.claim(action.id, auth), undefined, "duplicate claim");
    expected.push(wanted);
    audit(expected, externally());
    return action.intent;
  }

  async function accept(action, effect) {
    const intent = await execute(action, effect);
    apply(event(host, "ack-" + decisions, receipt(action, "accepted")));
    return intent;
  }

  // The single-slot setup is outside the 100 scheduled inputs. The same
  // parked worker continues across every block of the seeded sequence.
  async function setup() {
    apply(event("A", "root", submit("root", "W")));
    const start = apply(event(host, "initial", tick), ["start/root/W"])[0];
    const root = await accept(start, "start/root/W");
    const [ask] = apply(event("W", "hold", { kind: "park", attempt: root.attempt, grant: root.grant,
      open: [{ id: "initial", kind: "question", to: "A", body: "which?" }],
      waitFor: [{ kind: "question", id: "initial" }] }), ["deliver/root/A/which?"]);
    await accept(ask, "deliver/root/A/which?");
    apply(event("A", "helper", submit("helper", "X")));
    const helper = await accept(apply(event(host, "slot", tick), ["start/helper/X"])[0], "start/helper/X");
    const reply = event("A", "reply", { kind: "post", mail: { kind: "answer", id: "initial-reply",
      task: "root", attempt: root.attempt, from: "A", to: "W", replyTo: "initial", body: "ok" } });
    apply(reply);
    apply(reply, [], "duplicate");
    apply(event(host, "full", tick));
    const [done] = apply(event("X", "helper-result", report(helper, "ready")), ["deliver/helper/A/ready"]);
    await accept(done, "deliver/helper/A/ready");
    apply(event(host, "not-yielded", tick));
    apply(event(host, "free", release(helper)));
    const [resume] = apply(event(host, "resume", tick), ["resume/root/W/ok"]);
    const turn = await accept(resume, "resume/root/W/ok");
    assert.equal(turn.attempt, root.attempt);
    assert.notEqual(turn.grant, root.grant);
    return turn;
  }

  async function uncertain(action, name) {
    const begin = performance.now();
    const [probe] = apply(event(host, "lost-" + action.intent.kind + "-" + name, receipt(action, "unknown")), ["inspect/-/X"]);
    reopen();
    const pending = store.recover(facts(host));
    assert.equal(task(name).status, "uncertain");
    assert.equal(pending.graph.attempts.find(a => a.task === name).grant !== undefined, true);
    assert.equal(store.claim(action.id, facts(host)), undefined);
    assert.equal(probe.intent.original, action.id);
    await execute(probe, "inspect/-/X");
    assert.equal(store.unresolved(facts(host)).some(item => item.action === action.id), true);
    assert.equal(task(name).result, undefined);
    assert.ok(performance.now() - begin < contract.recoveryMs, "resolution deadline");
  }

  let at = "setup", step = 0;
  try {
    let turn = await setup();
    capacity = 2;
    const completed = [], stopped = [];
    let side, reply, outstanding;
    const rise = new Set([turn.grant]);
    for (const entry of rows) {
      const { op, round, cancel } = entry;
      at = op;
      step = entry.step;
      const name = "job-" + round;
      const q = "q-" + round;
      const text = "version-" + round;
      const key = "input-" + step;
      switch (op) {
        case "submit": {
          const revision = peer.read().graph.revision;
          apply(event("A", key, submit(name, "X")));
          const before = store.read();
          assert.throws(() => peer.apply(event("A", "stale-" + key, submit("phantom", "X")),
            facts("A"), revision), { code: "conflict" });
          assert.deepEqual(store.read(), before, "stale writer effects");
          break;
        }
        case "depend":
          apply(event("A", key, submit("blocked-" + round, "X", ["root"])));
          assert.equal(task("blocked-" + round).status, "blocked");
          break;
        case "ask": {
          const question = { kind: "question", from: "W", to: holder, task: "root",
            attempt: turn.attempt, id: q, followOwner: true, body: "which?" };
          const expectedAsk = "deliver/root/" + holder + "/which?";
          const [action] = apply(event("W", key, { kind: "post", mail: question }), [expectedAsk]);
          assert.equal(action.intent.message, q);
          await accept(action, expectedAsk);
          outstanding = true;
          break;
        }
        case "handoff": {
          const prior = holder;
          holder = holder === "A" ? "B" : "A";
          const expectedAsk = "deliver/root/" + holder + "/which?";
          const actions = apply(event(prior, key, { kind: "handoff", task: "root", to: holder, epoch }),
            outstanding ? [expectedAsk] : []);
          if (outstanding) {
            assert.equal(actions[0].intent.message, q);
            await accept(actions[0], expectedAsk);
          }
          assert.equal(task("root").owner, holder);
          apply(event(prior, "old-" + key, { kind: "stop", task: "root", epoch }), [], "stale");
          epoch++;
          break;
        }
        case "park":
          apply(event("W", key, { kind: "park", attempt: turn.attempt, grant: turn.grant,
            open: [], waitFor: [{ kind: "question", id: q }] }));
          assert.equal(read().attempts.find(a => a.id === turn.attempt).grant, undefined);
          break;
        case "reply":
          reply = event(holder, key, { kind: "post", mail: { kind: "answer",
            id: "answer-" + q, replyTo: q, task: "root", attempt: turn.attempt,
            from: holder, to: "W", body: text } });
          apply(reply);
          outstanding = false;
          break;
        case "duplicate": {
          apply(reply, [], "duplicate");
          const conflict = structuredClone(reply);
          conflict.fact.mail.body = "changed";
          apply(conflict, [], "conflict");
          assert.equal(read().mail.filter(m => m.kind === "answer" && m.replyTo === q).length, 1);
          break;
        }
        case "tick": {
          const wake = "resume/root/W/" + text, work = "start/" + name + "/X";
          const command = event(host, key, tick);
          const actions = apply(command, [wake, work]);
          apply(command, [], "duplicate");
          const resume = actions.find(a => a.intent.kind === "resume");
          const start = actions.find(a => a.intent.kind === "start");
          assert.deepEqual(resume.intent.messageIds, ["answer-" + q]);
          const original = turn;
          turn = await accept(resume, wake);
          assert.equal(turn.attempt, original.attempt);
          apply(event(host, "old-grant-" + key, release(original)), [], "stale");
          const lost = round === seed % 10;
          side = await execute(start, work, lost);
          for (const grant of [side.grant, turn.grant]) {
            assert.ok(grant && !rise.has(grant), "unique grant for each turn");
            rise.add(grant);
          }
          if (lost) {
            raced = true;
            await uncertain(start, name);
            assert.equal(externally().filter(row => row.id === start.id).length, 1);
          }
          apply(event(host, "accepted-" + key, receipt(start, "accepted")));
          assert.equal(task(name).status, "active");
          assert.equal(task(name).result, undefined);
          break;
        }
        case "stop": {
          const [action] = apply(event("A", key, { kind: "stop", task: name, epoch: 0 }), ["cancel/" + name + "/X"]);
          assert.equal(action.intent.attempt, side.attempt);
          await execute(action, "cancel/" + name + "/X");
          await uncertain(action, name);
          apply(event("A", "retry-" + key, { kind: "retry", task: name, epoch: 0 }), [], "stale");
          break;
        }
        case "report": {
          const value = "result-" + round;
          const command = event("X", key, report(side, value));
          if (cancel) {
            apply(command, [], "stale");
            stopped.push(command.id);
            assert.deepEqual(store.history(facts(host)).map(r => r.event.id), stopped, "late history");
            assert.equal(task(name).result, undefined);
            assert.equal(read().attempts.find(a => a.id === side.attempt).grant, side.grant);
            apply(event(host, "exit-" + key, { kind: "stopped", attempt: side.attempt, grant: side.grant }));
            assert.equal(task(name).status, "cancelled");
          } else {
            const effect = "deliver/" + name + "/A/" + value;
            const [action] = apply(command, [effect]);
            await accept(action, effect);
            completed.push(name);
            assert.equal(task(name).result, value);
          }
          break;
        }
        case "release":
          apply(event(host, key, release(side)));
          break;
        default: throw new Error("Unexpected input");
      }
    }
    at = "close";
    assert.deepEqual(read().mail.filter(m => m.kind === "result" && m.task.startsWith("job-")).map(m => m.task),
      completed, "only completed children notify owners");
    assert.ok(read().tasks.filter(t => t.id.startsWith("blocked-")).every(t => t.status === "blocked"));
    assert.equal(read().attempts.filter(a => a.grant).length, 1);
    const recipient = holder === "A" ? "B" : "A";
    apply(event(holder, "final-transfer", { kind: "handoff", task: "root", to: recipient, epoch }));
    const final = "deliver/root/" + recipient + "/final";
    await accept(apply(event("W", "final", report(turn, "final")), [final])[0], final);
    apply(event(host, "end", release(turn)));
    reopen();
    assert.deepEqual(read().pending, []);
    assert.equal(read().attempts.filter(a => a.grant).length, 0);
    const observed = externally();
    audit(expected, observed);
    if (!evidence) return;
    assert.equal(rows.length, contract.events);
    assert.equal(completed.length + stopped.length, contract.groups);
    assert.ok(stopped.length && completed.length && raced, "required interleavings");
    const summary = { seed, trace: hash(rows), events: rows.length, decisions, raceRound: seed % 10,
      completed: completed.length, stopped: stopped.length, effects: observed.length,
      receiver: hash(observed), elapsedMs: Math.round(performance.now() - started) };
    appendFileSync(join(out, "runs.jsonl"), json({ summary, events, observed }) + "\n");
    return summary;
  } catch (error) {
    const location = String(error.stack).split("\n").find(line => line.includes("/run.mjs:"));
    const signature = [at, error.code ?? error.name, location?.match(/run\.mjs:\d+/)?.[0]].join("/");
    const failure = { seed, at, step, signature, message: String(error.stack), events, expected };
    if (evidence) {
      writeFileSync(join(out, "failure.json"), json(failure) + "\n");
      if (expected.length) writeFileSync(join(out, "failed-receiver.jsonl"), readFileSync(file));
    }
    throw Object.assign(error, { signature, step });
  } finally {
    store.close();
    peer.close();
    rmSync(dir, { recursive: true, force: true });
  }
}


async function reduce(seed, rows, error) {
  const prefix = rows.slice(0, error.step);
  const deadline = performance.now() + 180000;
  const matches = async subset => {
    if (performance.now() >= deadline) throw new Error("Minimization budget exhausted");
    try {
      await exercise(seed, subset, false);
      return false;
    } catch (replay) {
      return replay.signature === error.signature && replay.step === error.step;
    }
  };
  const path = join(out, "counterexample.json");
  writeFileSync(path, json({ seed, prefix, minimal: false }) + "\n");
  if (!await matches(prefix)) return;
  const reduced = await minimize(prefix, matches);
  writeFileSync(path, json({ seed, prefix, reduced, minimal: true, criterion: "single deletion preserving failure site and step" }) + "\n");
}

try {
  const results = [];
  for (const { seed, rows } of frozen.inputs) {
    assert.deepEqual(rows, schedule(seed), "input plan changed");
    try {
      const summary = await exercise(seed, rows, true);
      results.push(summary);
      appendFileSync(join(out, "summary.jsonl"), json(summary) + "\n", { flush: true });
      if ((seed + 1) % 10 === 0) console.log("Validated seeds 0 through", seed);
    } catch (error) {
      console.error("Failed seed", seed, error.signature);
      try { await reduce(seed, rows, error); } catch (failed) { console.error(failed.message); }
      throw error;
    }
  }
  assert.equal(results.length, 100);
  assert.equal(new Set(results.map(r => r.trace)).size, 100);
  const total = key => results.reduce((n, row) => n + row[key], 0);
  const verdict = { scope: "C05 correctness", seeds: results.length, events: total("events"),
    decisions: total("decisions"), effects: total("effects"), inputs: hash(frozen), traces: hash(results) };
  assert.equal(verdict.events, 10000);
  writeFileSync(join(out, "verdict.json"), json(verdict) + "\n");
  console.log(json(verdict));
} finally {
  for (const child of children) if (child.connected) child.disconnect();
}
