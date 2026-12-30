import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const hash = text => createHash("sha256").update(text).digest("hex");

function transfers(mode, stopped) {
  const first = hash("review red");
  const second = hash("review blue");
  const effects = [["worker", "editor", "review red"], ["worker", "editor", "review blue"]];
  if (mode !== "native") {
    effects.push(["editor", "worker", second]);
    if (!stopped) effects.push(["lead", "worker", first]);
  }
  return {
    effects, completed: effects.map(row => row[0]).sort(), queued: 0,
    ...(mode === "managed" && {
      oldControl: "stale", late: stopped ? [first] : [],
      reports: ["applied", stopped ? "stale" : "applied"],
      tasks: [["lead", stopped ? "uncertain" : "succeeded", !stopped && first], ["editor", "succeeded", second]],
      grants: stopped ? ["red"] : [], pending: stopped ? ["cancel"] : [],
    }),
  };
}

function check(row, mode) {
  const pending = mode === "native-pending";
  const managed = mode === "managed";
  assert.deepEqual(row.handoff, transfers(mode, false));
  assert.deepEqual(row.stopped, transfers(mode, true));
  assert.deepEqual(row.hold, {
    held: ["keep-a", "cancel", "keep-b"], promoted: ["keep-a", "keep-b"],
    effects: [["keep-a", "keep-b"]], edit: "already_dispatching", queued: 0,
  });
  assert.deepEqual(row.reopen, {
    held: ["keep-a", "cancel", "keep-b", "editable"],
    dispatches: [["keep-a", "keep-b", "new"]],
    received: [["keep-a", "keep-b", "new"]],
    queued: 0, restored: "edit before dispatch", draft: "unsent draft",
    alreadySending: 1, cancellation: "withdrawn", replay: "not_found",
  });
  assert.deepEqual(row.loss, {
    failure: "injected receipt failure", saved: pending ? 1 : 0, queued: 0,
    attempts: managed || pending ? 1 : 2, effects: managed || pending ? 1 : 2,
    state: managed ? "uncertain" : pending ? "pending" : "completed",
    afterEvidence: managed ? "active" : pending ? "completed" : null, workCompleted: false,
  });
  assert.deepEqual(row.expiry, { retained: ["at-limit", "pending"], pruned: 1 });
  assert.deepEqual(row.admission, { queuedBefore: 1, effectsBefore: 0, effectsAfter: 1, queuedAfter: 0 });
  assert.deepEqual(row.intent, { queuedBefore: 0, effectsBefore: 0, effectsAfter: 1, queuedAfter: 0 });
  for (const metric of [row.elapsedNs, row.maxRSSKiB]) assert.ok(metric > 0);
}

const read = file => JSON.parse(readFileSync(file, "utf8"));
function checkFiles(file, mode) {
  const row = read(file);
  check(row, mode);
  const prefix = join(dirname(file), mode + "-");
  assert.deepEqual(read(prefix + "crash.json"), {
    hit: "intent,admission,held,receipt-failure,handoff,stopped", signal: "SIGKILL",
  });
  const invocations = [];
  for (const name of ["handoff", "stopped"]) {
    const load = phase => readFileSync(prefix + name + "-" + phase + ".jsonl", "utf8")
      .trim().split("\n").map(line => JSON.parse(line));
    const before = load("save");
    const after = load("restart");
    assert.equal(before.length, 2);
    assert.deepEqual(after.slice(0, 2), before);
    assert.deepEqual(after.map(r => [r.recipientId, r.accountId, r.text]), row[name].effects);
    for (const item of after) {
      assert.equal(item.instance, item.recipientId + "-1");
      assert.equal(item.digest, hash(item.text));
      assert.equal(item.messageIds.length, 1);
      assert.ok(item.callId);
      invocations.push(item.callId);
    }
    assert.equal(new Set(after.map(item => item.messageIds[0])).size, after.length);
  }
  return invocations;
}

const [baseline, fixed, candidate] = process.argv.slice(2);
if (baseline === "--compare") {
  const invocations = [];
  for (const mode of ["native", "native-pending", "managed"]) {
    for (let round = 1; round <= 3; round++) {
      const file = join(fixed, "round-" + round, mode + "-restart.json");
      invocations.push(...checkFiles(file, mode));
    }
  }
  assert.equal(new Set(invocations).size, invocations.length);
  console.log(JSON.stringify({ repeats: 3, modes: 3, invocations: invocations.length, endpoint: "local document writer" }));
} else if (!baseline) {
  const valid = {
    handoff: transfers("managed", false), stopped: transfers("managed", true),
    reopen: {
      held: ["keep-a", "cancel", "keep-b", "editable"],
      dispatches: [["keep-a", "keep-b", "new"]],
      received: [["keep-a", "keep-b", "new"]],
      queued: 0, restored: "edit before dispatch", draft: "unsent draft",
      alreadySending: 1, cancellation: "withdrawn", replay: "not_found",
    },
    hold: { held: ["keep-a", "cancel", "keep-b"], promoted: ["keep-a", "keep-b"],
      effects: [["keep-a", "keep-b"]], edit: "already_dispatching", queued: 0 },
    loss: { failure: "injected receipt failure", saved: 0, queued: 0, attempts: 1,
      effects: 1, state: "uncertain", afterEvidence: "active", workCompleted: false },
    expiry: { retained: ["at-limit", "pending"], pruned: 1 },
    admission: { queuedBefore: 1, effectsBefore: 0, effectsAfter: 1, queuedAfter: 0 },
    intent: { queuedBefore: 0, effectsBefore: 0, effectsAfter: 1, queuedAfter: 0 },
    elapsedNs: 1, maxRSSKiB: 1,
  };
  check(valid, "managed");
  const mutations = [
    v => { v.handoff.effects[3][0] = "editor"; },
    v => { v.handoff.effects[2][2] = v.handoff.effects[3][2]; },
    v => { v.handoff.oldControl = "applied"; },
    v => v.handoff.completed.pop(), v => v.stopped.effects.push(v.handoff.effects[3]),
    v => v.stopped.late.pop(), v => v.stopped.grants.pop(), v => v.stopped.pending.pop(),
    v => { v.stopped.tasks[0][2] = v.stopped.late[0]; },
    v => { v.stopped.reports[1] = "applied"; },
    v => v.reopen.dispatches[0].push("cancel"), v => v.reopen.received[0].reverse(),
    v => { v.reopen.draft = "first"; }, v => { v.reopen.alreadySending = 0; },
    v => { v.reopen.restored = null; }, v => { v.reopen.replay = "withdrawn"; },
    v => v.hold.effects[0].push("cancel"), v => v.hold.effects[0].reverse(),
    v => { v.hold.edit = "withdrawn"; }, v => { v.loss.effects++; }, v => { v.loss.effects--; },
    v => { v.loss.workCompleted = true; }, v => { v.loss.failure = null; },
    v => { v.loss.saved = 1; }, v => v.expiry.retained.pop(),
    v => { v.admission.effectsAfter = 0; }, v => { v.admission.effectsBefore = 1; }, v => { v.intent.queuedBefore++; },
  ];
  for (const corrupt of mutations) {
    const record = structuredClone(valid);
    corrupt(record);
    assert.throws(() => check(record, "managed"), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: mutations.length, equivalent: true }));
} else {
  checkFiles(baseline, "native");
  if (fixed) checkFiles(fixed, "native-pending");
  if (candidate) checkFiles(candidate, "managed");
  console.log(JSON.stringify({ native: true, pending: Boolean(fixed),
    managed: Boolean(candidate), endpoint: "local document writer" }));
}
