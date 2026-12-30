import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const hash = value => createHash("sha256").update(value).digest("hex");
const expected = [
  { label: "first", text: "red\ngreen\nred\n", summary: { lines: 3, duplicates: ["red"] } },
  { label: "second", text: "orange\nblue\nblue\nblue\n", summary: { lines: 4, duplicates: ["blue"] } },
];

function judge(report, writes, inbox, crash) {
  assert.equal(report.finished, true);
  assert.equal(report.crash, crash);
  assert.ok(report.distinct);
  assert.deepEqual(report.switches, [1, 2, "drain_required", 3, "stale"]);
  assert.deepEqual(report.stale, { stopped: true, status: "stale" });
  assert.equal(report.disabledBeforeDrain, true);
  assert.equal(report.accountRestored, true);
  assert.equal(report.epochAfter, 3);
  if (crash) {
    assert.equal(report.interruption.signal, "SIGKILL");
    assert.notEqual(report.interruption.before, report.interruption.after);
  } else assert.equal(report.interruption, undefined);
  assert.deepEqual(report.batches.map(row => row.mode), ["native", "shadow", "managed", "native"]);
  assert.equal(writes.length, 8);
  assert.equal(inbox.length, 8);
  const all = report.batches.flatMap(batch => batch.jobs);
  assert.equal(new Set(all.map(row => row.task)).size, 8);
  assert.equal(new Set(all.map(row => row.question)).size, 8);
  assert.equal(new Set(all.map(row => row.message)).size, 8);
  assert.equal(new Set(writes.map(row => row.call)).size, 8);
  assert.equal(new Set(inbox.map(row => row.notification)).size, 8);
  for (const [index, batch] of report.batches.entries()) {
    const managed = batch.mode === "managed";
    assert.equal(batch.kernelChanged, managed);
    assert.equal(batch.pendingBlocked, true);
    assert.equal(batch.rejected, 4);
    assert.equal(batch.progress, 2);
    assert.deepEqual(batch.jobs.map(j => j.label), ["second", "first"]);
    for (const [i, job] of batch.jobs.entries()) {
      const expectedJob = expected[1 - i];
      assert.equal(job.artifact, hash(expectedJob.text));
      assert.match(job.message, managed ? /^ak2-[0-9a-f]{64}$/ : /^l1-[0-9a-f]{64}$/);
      assert.equal(job.preview, batch.mode === "shadow" ? "ready" : undefined);
      const record = writes[index * 2 + i];
      assert.ok(record.pid > 0);
      assert.equal(record.message, job.message);
      assert.equal(record.artifact, job.artifact);
      assert.deepEqual(record.summary, expectedJob.summary);
      assert.equal(record.call, job.call);
      const delivered = inbox.find(line => line.task === job.task);
      assert.ok(delivered);
      assert.equal(delivered.recipient, report.owner);
      assert.equal(delivered.message, job.message);
      assert.deepEqual(delivered.summary, expectedJob.summary);
    }
  }
  assert.deepEqual(report.native, { completed: 8, queued: 0, next: 9 });
  assert.deepEqual(report.managed, { accepted: 2, held: 0, answered: 2 });
  assert.equal(report.wrongReceipt, true);
  assert.equal(report.replays, 8);
  assert.equal(report.revoked, true);
}

function validate(args) {
  judge(...args);
  for (const alter of [
    ([r]) => { r.batches[1].kernelChanged = true; },
    ([r]) => { r.batches[2].kernelChanged = false; },
    ([r]) => { r.stale.status = "reclaimed"; },
    ([r]) => { r.epochAfter = 0; },
    ([r]) => { r.native.next++; },
    ([, w]) => w.pop(),
    ([, w]) => { w[2].call = w[1].call; },
    ([, , rows]) => { rows[0].recipient = "somebody-else"; },
    ([, , rows]) => { rows[1].summary = rows[0].summary; },
    ([, , rows]) => { rows[0].notification = rows[1].notification; },
  ]) {
    const copy = structuredClone(args);
    alter(copy);
    assert.throws(() => judge(...copy), assert.AssertionError);
  }
}

if (!process.argv[2]) {
  const writes = [], inbox = [];
  const batches = ["native", "shadow", "managed", "native"].map((mode, index) => {
    const jobs = expected.toReversed().map(({ text, label, summary }) => {
      const task = index + label;
      const message = (mode === "managed" ? "ak2-" : "l1-") + hash(task);
      writes.push({ message, pid: 1, artifact: hash(text), call: task, summary });
      inbox.push({ recipient: "owner", message, task, notification: task, summary });
      return { label, task, artifact: hash(text), question: task, message, call: task,
        preview: mode === "shadow" ? "ready" : undefined };
    });
    return { jobs, mode, pendingBlocked: true, rejected: 4, progress: 2, kernelChanged: mode === "managed" };
  });
  validate([{ finished: true, crash: true, owner: "owner", distinct: true,
    switches: [1, 2, "drain_required", 3, "stale"], stale: { stopped: true, status: "stale" },
    disabledBeforeDrain: true, accountRestored: true, epochAfter: 3,
    interruption: { signal: "SIGKILL", before: 1, after: 2 }, batches,
    native: { completed: 8, queued: 0, next: 9 }, managed: { accepted: 2, held: 0, answered: 2 },
    wrongReceipt: true, replays: 8, revoked: true }, writes, inbox, true]);
  console.log(JSON.stringify({ rejected: 10 }));
} else {
  const dir = process.argv[2];
  const read = (label, name) => readFileSync(join(dir, label, name), "utf8").trimEnd();
  const runs = ["normal", "crash-1", "crash-2", "crash-3"];
  for (const label of runs) {
    const records = name => read(label, name).split("\n").map(line => JSON.parse(line));
    const report = JSON.parse(read(label, "case.json"));
    const args = [report, records("reviewer.jsonl"), records("inbox.jsonl"), label !== "normal"];
    validate(args);
  }
  console.log(JSON.stringify({ scope: "Paseo review switch", runs, observedWrites: 32 }));
}
