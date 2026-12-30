import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { taskFromSource } from "./grouping/index.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const model = "qwen3:4b-instruct-2507-q4_K_M";
const read = path => JSON.parse(readFileSync(path, "utf8"));
const lines = path => readFileSync(path, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
const [out, old] = process.argv.slice(2);
const data = readFileSync(old, "utf8");
const task = taskFromSource(data);
function trial(row, arm, control, codexLog, claudeLog) {
  assert.equal(row.arm, arm);
  assert.equal(row.phase, "complete");
  assert.equal(row.violation, undefined);
  assert.equal(row.model, model);
  assert.equal(control.phase, "complete");
  assert.ok(control.denied.length && control.violation);
  const { codex, claude, responses, messages, proposal, regression, records } = row;
  for (const key of ["session", "turn", "item", "message", "input", "output"]) {
    for (const actor of [codex, claude]) assert.match(actor[key], /^[a-f0-9]{64}$/);
    assert.notEqual(codex[key], claude[key]);
  }
  assert.ok(codex.pid > 0 && claude.pid > 0 && codex.pid !== claude.pid);
  assert.deepEqual(row.launch, { pid: claude.pid, pinned: true, empty: true, strict: true });
  assert.deepEqual(row.init, { model, version: "2.1.150", tools: 0, servers: 0 });
  assert.equal(codex.input, hash(task.implement));
  assert.equal(codex.output, hash(proposal));
  assert.equal(claude.input, hash(task.review(proposal)));
  assert.equal(claude.output, hash(regression));
  const grade = task.grade(proposal, regression);
  assert.deepEqual(grade, row.grade);
  assert.equal(grade.passed, true);
  for (const [summary, journal, actor] of [[responses, codexLog, codex], [messages, claudeLog, claude]]) {
    assert.equal(summary.requests, 1);
    assert.equal(summary.completed, 1);
    assert.equal(summary.model, model);
    assert.equal(summary.ok, true);
    assert.equal(summary.calls.length, 1);
    const [call] = summary.calls;
    assert.deepEqual(journal.map(e => e.phase), actor === codex
      ? ["request", "response", "closed"] : ["request", "usage", "response", "closed"]);
    assert.deepEqual(journal.at(-1), { ...call, phase: "closed", violations: [] });
    assert.equal(call.outputHash, actor.output);
    assert.equal(call.status, 200);
    assert.deepEqual(call.tools, []);
    assert.equal(summary.inputTokens, call.inputTokens);
    assert.equal(summary.outputTokens, call.outputTokens);
    assert.ok(call.inputTokens > 0 && call.outputTokens > 0 && call.inputTokens + call.outputTokens <= 32768);
  }
  assert.deepEqual(responses.calls[0].inputHashes, [codex.input]);
  assert.deepEqual(messages.calls[0].userHashes, [[...control.envelope.prefix, claude.input]]);
  assert.deepEqual(messages.calls[0].envelope, control.envelope);
  assert.equal(messages.calls[0].messageHash, claude.assistant);
  assert.equal(records.length, arm === "native" ? 0 : 2);
  for (const [i, record] of records.entries()) {
    const actor = i ? claude : codex;
    assert.equal(record.task, i ? "review" : "implement");
    assert.equal(record.id, actor.message);
    assert.equal(record.artifact, i ? codex.output : hash(data));
    assert.equal(record.output, actor.output);
    for (const key of ["attempt", "grant", "invocation"]) {
      assert.match(record[key], /^[a-f0-9]{64}$/);
      assert.notEqual(record[key], records[1-i][key]);
    }
  }
  return { arm, correct: grade.correct, review: grade.reviewPassed, inputTokens: responses.inputTokens + messages.inputTokens,
    outputTokens: responses.outputTokens + messages.outputTokens, managedReceipts: records.length };
}
function observe(dir) {
  return [read(join(dir, "routes.json")), lines(join(dir, "meter.jsonl")), lines(join(dir, "messages.jsonl"))];
}

if (process.argv[4] === "controls") {
  const sample = { ...read(join(out, "pair.json")), arm: "native", records: [] };
  const refs = observe(out);
  trial(sample, "native", ...refs);
  sample.arm = "managed";
  sample.records = [sample.codex, sample.claude].map((actor, i) => ({
    task: i ? "review" : "implement", id: actor.message, artifact: i ? sample.codex.output : hash(data),
    output: actor.output, attempt: hash("attempt" + i), grant: hash("grant" + i), invocation: hash("call" + i),
  }));
  trial(sample, "managed", ...refs);
  const corruptions = [
    r => r.records.reverse(), r => r.records.pop(), r => { r.records[1].artifact = hash("another"); },
    r => { r.claude.input = hash("extra"); }, r => { r.codex.pid = r.claude.pid; },
    r => { r.claude.session = r.codex.session; }, r => { r.regression = "{}"; },
    r => { r.messages.calls[0].userHashes[0].push(hash("leak")); },
    r => { r.records[1].grant = r.records[0].grant; }, r => { r.responses.outputTokens++; },
  ];
  for (const change of corruptions) {
    const row = structuredClone(sample);
    change(row);
    assert.throws(() => trial(row, "managed", ...refs));
  }
  console.log(JSON.stringify({ rejected: corruptions.length, referenceOnly: true }));
} else {
  const seen = new Set();
  const results = ["native", "managed"].map(arm => {
    const dir = join(out, arm);
    const row = read(join(dir, "pair.json"));
    for (const key of [row.scope, row.operator, row.codex.session, row.claude.session]) {
      assert.match(key, /^[0-9a-f]{64}$/);
      assert.ok(!seen.has(key));
      seen.add(key);
    }
    return trial(row, arm, ...observe(dir));
  });
  console.log(JSON.stringify({ model, task: "historical grouping", results }));
}
