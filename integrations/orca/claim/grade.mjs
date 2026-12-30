import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const denied = ["task_not_startable", "task_not_startable", "consumer_fenced"];
const drift = ["task_not_startable", "task_not_startable"];
const old = ["started", "reserved"];
const normal = ["question", "progress"];
const fifo = ["progress", "question"];

function check(row, mode) {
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
    }
  }
}

const [mode, file, native] = process.argv.slice(2);
if (!mode) {
  const good = {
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
    check(row, mode);
    if (baseline) {
      assert.deepEqual(row.host, baseline[i].host);
      if (mode === "shadow" || mode === "off") assert.deepEqual(row.sql, baseline[i].sql);
    }
  }
  console.log(JSON.stringify({ mode, repeats: rows.length, contract: "OR05 OR08 L1" }));
}
