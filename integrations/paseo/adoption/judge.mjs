import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const hash = value => createHash("sha256").update(value).digest("hex");
const reportChoices = { applied: "apply", denied: "denied", unknown: "unknown",
  stale: "stale", duplicate: "duplicate", conflict: "conflict" };
const expected = [
  { label: "first", text: "red\ngreen\nred\n", summary: { lines: 3, duplicates: ["red"] } },
  { label: "second", text: "orange\nblue\nblue\nblue\n", summary: { lines: 4, duplicates: ["blue"] } },
];

function judge(report, writes, inbox, crash, questions) {
  assert.equal(report.finished, true);
  assert.equal(report.crash, crash);
  assert.ok(report.distinct);
  assert.match(report.scope, /^[0-9a-f]{64}$/);
  assert.match(report.instance, /^[0-9a-f]{64}$/);
  assert.deepEqual(report.switches, [1, 2, "drain_required", 3, "stale"]);
  const { stopped, prior, replacement, call, early, late } = report.stale;
  assert.equal(stopped, true);
  assert.ok(prior && replacement && prior !== replacement);
  assert.deepEqual(early, { refusal: "stale", endpoint: "stale" });
  assert.deepEqual(late, { negative: "stale", positive: "stale" });
  assert.equal(writes[4].claimId, replacement);
  assert.equal(writes[4].call, call);
  assert.ok(!writes.some(row => row.claimId === prior));
  assert.equal(new Set(writes.map(row => row.claimId)).size, 8);
  assert.equal(report.disabledBeforeDrain, true);
  assert.equal(report.accountRestored, true);
  assert.equal(report.epochAfter, 3);
  if (crash) {
    assert.equal(report.interruption.signal, "SIGKILL");
    assert.notEqual(report.interruption.before, report.interruption.after);
  } else assert.equal(report.interruption, undefined);
  assert.deepEqual(report.batches.map(row => row.mode), ["native", "shadow", "managed", "native"]);
  assert.deepEqual(report.batches.map(row => row.delivery), ["native", "shadow", "native", "managed"]);
  assert.equal(report.batches[1].previewUnchanged, true);
  assert.equal(questions.length, 4);
  assert.equal(new Set(questions.map(row => row.id)).size, 4);
  assert.ok(report.reviewer && report.reviewer !== report.owner);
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
    assert.equal(batch.questionPosition, index + 1);
    const waiting = batch.jobs[1];
    assert.deepEqual(questions[index], { id: questions[index].id, task: waiting.task,
      recipient: report.reviewer, artifact: waiting.artifact, question: waiting.question });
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
      if (managed) {
        assert.match(job.attempt, /^[0-9a-f]{64}$/);
        assert.match(job.grant, /^[0-9a-f]{64}$/);
        const expectedBinding = {
          scope: report.scope, operation: job.message, generation: 2, instance: report.instance,
          attempt: hash(JSON.stringify([job.task, job.attempt, record.call])),
          grant: hash(JSON.stringify([job.grant, record.claimId])),
          version: record.artifact,
        };
        assert.deepEqual(record.binding, expectedBinding);
        assert.deepEqual(job.binding, expectedBinding);
        assert.deepEqual(job.capture, reportChoices);
        assert.deepEqual(job.ack, reportChoices);
      } else {
        assert.equal(record.binding, undefined);
        for (const name of ["binding", "capture", "ack", "attempt", "grant"]) assert.equal(job[name], undefined);
      }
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
    ([r]) => { r.stale.early.endpoint = "wrote"; },
    ([r]) => { r.stale.late.negative = "released"; },
    ([r]) => { r.stale.late.positive = "applied"; },
    ([r]) => { r.stale.prior = r.stale.replacement; },
    ([r]) => { r.batches[1].previewUnchanged = false; },
    ([r]) => { r.batches[2].delivery = "managed"; },
    ([r]) => { r.batches[2].jobs[0].capture.conflict = "duplicate"; },
    ([r]) => { r.batches[2].jobs[1].ack.stale = "apply"; },
    ([r]) => { r.batches[2].jobs[0].grant = r.batches[2].jobs[1].grant; },
    ([r]) => { r.batches[2].jobs[1].attempt = r.batches[2].jobs[0].attempt; },
    ([r]) => { r.batches[1].jobs[1].capture = reportChoices; },
    ([, w]) => { w[5].binding.instance = hash("other device"); },
    ([, w]) => { w[5].binding.version = w[4].artifact; },
    ([, , , , q]) => { q[1].task = q[0].task; },
    ([, , , , q]) => { q[2].recipient = "wrong"; },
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
  const writes = [], inbox = [], questions = [];
  const scope = hash("scope"), instance = hash("instance");
  const batches = ["native", "shadow", "managed", "native"].map((mode, index) => {
    const jobs = expected.toReversed().map(({ text, label, summary }) => {
      const task = index + label;
      const message = (mode === "managed" ? "ak2-" : "l1-") + hash(task);
      writes.push({ message, pid: 1, artifact: hash(text), call: task, summary, claimId: "claim-" + task });
      inbox.push({ recipient: "owner", message, task, notification: task, summary });
      const job = { label, task, artifact: hash(text), question: task, message, call: task,
        preview: mode === "shadow" ? "ready" : undefined };
      if (mode === "managed") {
        job.attempt = hash(task);
        job.grant = hash(message);
        job.binding = { scope, instance, operation: message, version: job.artifact, generation: 2,
          attempt: hash(JSON.stringify([task, job.attempt, task])),
          grant: hash(JSON.stringify([job.grant, "claim-" + task])) };
        writes.at(-1).binding = structuredClone(job.binding);
        job.capture = { ...reportChoices };
        job.ack = { ...reportChoices };
      }
      return job;
    });
    questions.push({ id: "q" + index, task: jobs[1].task, question: jobs[1].question,
      recipient: "peer", artifact: jobs[1].artifact });
    return { jobs, mode, pendingBlocked: true, rejected: 4, progress: 2, kernelChanged: mode === "managed",
      delivery: ["native", "shadow", "native", "managed"][index], questionPosition: index + 1,
      previewUnchanged: mode === "shadow" };
  });
  validate([{ finished: true, crash: true, owner: "owner", distinct: true, scope, instance,
    reviewer: "peer", switches: [1, 2, "drain_required", 3, "stale"],
    stale: { stopped: true, prior: "old", replacement: writes[4].claimId, call: writes[4].call,
      early: { refusal: "stale", endpoint: "stale" }, late: { negative: "stale", positive: "stale" } },
    disabledBeforeDrain: true, accountRestored: true, epochAfter: 3,
    interruption: { signal: "SIGKILL", before: 1, after: 2 }, batches,
    native: { completed: 8, queued: 0, next: 9 }, managed: { accepted: 2, held: 0, answered: 2 },
    wrongReceipt: true, replays: 8, revoked: true }, writes, inbox, true, questions]);
  console.log(JSON.stringify({ rejected: 24 }));
} else {
  const dir = process.argv[2];
  const read = (label, name) => readFileSync(join(dir, label, name), "utf8").trimEnd();
  const runs = ["normal", "crash-1", "crash-2", "crash-3"];
  for (const label of runs) {
    const records = name => read(label, name).split("\n").map(line => JSON.parse(line));
    const report = JSON.parse(read(label, "case.json"));
    const args = [report, records("reviewer.jsonl"), records("inbox.jsonl"), label !== "normal",
      records("questions.jsonl")];
    validate(args);
  }
  console.log(JSON.stringify({ scope: "Paseo review switch", runs, observedWrites: 32 }));
}
