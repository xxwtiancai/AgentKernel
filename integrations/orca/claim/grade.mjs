import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const denied = ["task_not_startable", "task_not_startable", "consumer_fenced"];
const drift = ["task_not_startable", "task_not_startable"];
const old = ["started", "reserved"];
const normal = ["question", "progress"];
const fifo = ["progress", "question"];
const actor = "11111111-1111-4111-8111-111111111111";
const successor = "22222222-2222-4222-8222-222222222222";

function checkTransfer(transfer, successFirst) {
  const { previousPid, oldDispatch, dispatch, order } = transfer;
  assert.ok(Number.isSafeInteger(previousPid) && previousPid > 0);
  assert.match(oldDispatch, /^ctx_[a-f0-9]{12}$/);
  assert.match(dispatch, /^ctx_[a-f0-9]{12}$/);
  assert.notEqual(oldDispatch, dispatch);
  assert.deepEqual(transfer.claimed, [1, actor, oldDispatch, "pending", "starting", null, 1]);
  assert.deepEqual(transfer.switchFailure, ["SQLITE_IOERR", "consumer_fenced", "ready"]);
  assert.deepEqual(transfer.paused, [previousPid, 1, 2, "task_not_startable"]);
  assert.deepEqual(transfer.rejected, Array(5).fill("consumer_fenced"));
  assert.deepEqual(transfer.frozen, [2, successor, oldDispatch, "pending", "starting", null, 2]);
  assert.deepEqual(order, successFirst ? ["succeeded", "failed"] : ["failed", "succeeded"]);
  assert.deepEqual(transfer.late, ["inactive_dispatch", "inactive_dispatch"]);
  assert.equal(transfer.negative, false);
  assert.deepEqual(transfer.endpoint, [[dispatch, dispatch, "term_next", successor]]);
  assert.deepEqual(transfer.replacement, [2, successor, dispatch, "dispatched", "ready", "term_next", 2]);
  assert.deepEqual(transfer.afterLate, transfer.replacement);
  assert.deepEqual(transfer.final, ["completed", "successor-result", oldDispatch, 2, null]);
  assert.deepEqual(transfer.effects, [{ dispatch, generation: 2, task: "next" }]);
}

function check(row, mode, index = 0) {
  const claims = mode === "claim" || mode === "both";
  const mail = mode === "mail" || mode === "both";
  assert.deepEqual(row.refused, denied);
  assert.equal(row.orphans, 0);
  assert.deepEqual(row.mails, mail ? fifo : normal);
  assert.equal(row.duplicate, true);
  assert.deepEqual(row.late, ["inactive_dispatch", null, true]);
  assert.deepEqual(row.start, [["local", "completed", "succeeded"], ["other", "pending", "starting"]]);
  assert.deepEqual(row.placement, ["remote", 2, null]);
  assert.deepEqual(row.drift, claims || mode === "reference" ? drift : old);
  assert.equal(row.mailCalls, mail ? 1 : 0);
  if (!claims && mode !== "shadow") assert.deepEqual(row.decisions, []);
  if (claims || mode === "shadow") {
    assert.ok(row.decisions.some(d => d.task === "local" && d.kind === "wait" && d.gates === 1));
    assert.ok(row.decisions.some(d => d.task === "local" && d.kind === "ready" && !d.gates));
    if (claims) {
      assert.ok(row.decisions.some(d => d.task === "remote" && d.kind === "ready" && d.deps === 1));
      assert.ok(row.decisions.some(d => d.task === "remote" && d.kind === "wait" && d.deps === 1));
      assert.ok(!row.decisions.some(d => d.task === "other"));
      assert.equal(row.fenced, true);
      checkTransfer(row.transfer, (index + Number(mode === "both")) % 2);
    }
  }
}

const [mode, file, native] = process.argv.slice(2);
if (!mode) {
  const oldDispatch = "ctx_123456789abc", dispatch = "ctx_987654321abc";
  const replacement = [2, successor, dispatch, "dispatched", "ready", "term_next", 2];
  const transfer = {
    oldDispatch, dispatch, previousPid: 101,
    claimed: [1, actor, oldDispatch, "pending", "starting", null, 1],
    switchFailure: ["SQLITE_IOERR", "consumer_fenced", "ready"],
    paused: [101, 1, 2, "task_not_startable"], rejected: Array(5).fill("consumer_fenced"),
    frozen: [2, successor, oldDispatch, "pending", "starting", null, 2],
    order: ["succeeded", "failed"], late: ["inactive_dispatch", "inactive_dispatch"],
    negative: false, endpoint: [[dispatch, dispatch, "term_next", successor]], replacement, afterLate: replacement,
    final: ["completed", "successor-result", oldDispatch, 2, null],
    effects: [{ dispatch, generation: 2, task: "next" }],
  };
  const good = {
    transfer,
    refused: denied, orphans: 0, mails: fifo, duplicate: true,
    late: ["inactive_dispatch", null, true], start: [["local", "completed", "succeeded"], ["other", "pending", "starting"]],
    placement: ["remote", 2, null], drift, mailCalls: 1, fenced: true,
    decisions: [{ task: "local", kind: "wait", gates: 1 }, { task: "local", kind: "ready", gates: 0 },
      { task: "remote", kind: "ready", deps: 1 }, { task: "remote", kind: "wait", deps: 1 }],
  };
  check(good, "both");
  const mutations = [
    { refused: denied.slice(1) }, { orphans: 1 }, { drift: old }, { fenced: false },
    { placement: ["remote", 2, "late"] }, { mails: normal }, { mailCalls: 0 }, { duplicate: false },
    { start: good.start.concat(good.start) }, { decisions: [] }, { late: [null, null, true] },
    { decisions: [...good.decisions, { task: "other" }] },
    ...[{ claimed: [] }, { dispatch: oldDispatch }, { paused: [101, 1, 1, "task_not_startable"] },
      { switchFailure: [] }, { rejected: Array(4).fill("consumer_fenced") }, { frozen: replacement },
      { order: ["failed", "succeeded"] },
      { late: ["inactive_dispatch", null] }, { negative: true }, { afterLate: [] },
      { final: ["completed", "stale", oldDispatch, 2, null] },
      { endpoint: [[oldDispatch, oldDispatch, "term_next", actor]] },
      { effects: [] }, { effects: [...transfer.effects, ...transfer.effects] }]
      .map(change => ({ transfer: { ...transfer, ...change } })),
  ];
  for (const changes of mutations) {
    assert.throws(() => check({ ...good, ...changes }, "both"), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: mutations.length }));
} else {
  const read = path => JSON.parse(readFileSync(path, "utf8"));
  const rows = read(file);
  const baseline = native && read(native);
  assert.equal(rows.length, 3);
  for (const [i, row] of rows.entries()) {
    check(row, mode, i);
    if (mode === "claim" || mode === "both") {
      const effects = readFileSync(file + "." + i + ".effects", "utf8").trim().split("\n").map(line => JSON.parse(line));
      assert.deepEqual(effects, row.transfer.effects);
    }
    if (baseline) {
      assert.deepEqual(row.host, baseline[i].host);
      if (mode === "shadow" || mode === "off") assert.deepEqual(row.sql, baseline[i].sql);
    }
  }
  console.log(JSON.stringify({ mode, repeats: rows.length, contract: "OR05 OR08 L1" }));
}
