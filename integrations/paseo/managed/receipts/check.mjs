import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function check(row, mode) {
  const pending = mode === "native-pending";
  const managed = mode === "managed";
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
const [baseline, fixed, candidate] = process.argv.slice(2);
if (!baseline) {
  const valid = {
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
  check(read(baseline), "native");
  if (fixed) check(read(fixed), "native-pending");
  if (candidate) check(read(candidate), "managed");
  console.log(JSON.stringify({ native: true, pending: Boolean(fixed),
    managed: Boolean(candidate), endpoint: "local document writer" }));
}
