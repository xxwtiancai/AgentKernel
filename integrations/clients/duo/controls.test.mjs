import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "./judge.mjs";

const hash = input => createHash("sha256").update(input).digest("hex");
const json = JSON.stringify;
const lines = rows => rows.map(row => json(row) + "\n").join("");

// Synthetic records are confined to the observer controls. The hosted job supplies its own files.
function example() {
  const project = "kit-48";
  const request = { project, original: { capacity: 16, occupied: 3 }, current: { capacity: 9, occupied: 4 } };
  const draft = { slots: 13, project }, review = { maximum: 5, decision: "reject" };
  const repair = { project, slots: 5 }, verify = { decision: "accept", maximum: 5 };
  const files = { "draft.json": lines([draft]), "repair.json": lines([repair]) };
  const turns = [
    ["draft", "pi", [request.original], draft],
    ["review", "opencode", [request.current, draft], review],
    ["repair", "pi", [request.current, draft, review], repair],
    ["verify", "opencode", [request.current, repair], verify],
  ];
  const trace = turns.map(([stage, client, facts, answer], i) => {
    const prompt = [project, ...facts.map(value => json(value))].join("\n");
    const reply = i === 0 ? "```json\n" + json(answer) + "\n```" : json(answer, null, 2);
    const artifact = hash(files[i < 2 ? "draft.json" : "repair.json"]);
    return { stage, client, pid: 400 + i, session: hash(stage), attempt: "attempt-" + i, grant: "permit-" + i,
      ticket: "ticket-" + i, prompt, reply, inputTokens: 90, outputTokens: 18, artifact };
  });
  const final = { status: "done", project, slots: 5, artifact: trace[3].artifact };
  return { request, trace, files, final };
}

function observe(t, change = () => {}, damage = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), "duo-control-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sample = example();
  change(sample);
  const { files, request, trace, final } = sample;
  files["request.json"] = lines([request]);
  files["trace.jsonl"] = lines(trace);
  files["final.json"] = lines([final]);
  const events = [];
  for (const row of trace) {
    const { stage, inputTokens, outputTokens, client, pid, attempt, grant } = row;
    const { artifact, ...saved } = row;
    files[stage + ".reply.json"] = lines([saved]);
    events.push({ stage, phase: "version", client },
      { stage, phase: "launched", pid, task: "task-" + stage, attempt, permit: grant, input: hash(row.prompt) },
      { stage, phase: "closed", code: 0, signal: null, stdoutHash: hash(stage), stderrHash: hash("") },
      { stage, phase: "cli_events", events: client === "pi" ? ["session", "agent_end", "agent_settled"]
        : ["step_start", "text", "step_finish"] });
    files[stage + ".meter.jsonl"] = lines([
      { event: "request", elapsedMs: 5, model: "qwen3:4b-instruct-2507-q4_K_M", input: hash(row.prompt),
        request: hash("body-" + stage), count: 2, roles: ["system", "user"], stream: true, usage: true,
        tools: 0, matchedModel: true, outputLimit: 1024, ...(row.client === "pi" && { system: hash("instructions") }) },
      { event: "response", elapsedMs: 50, response: hash("response-" + stage), output: hash(row.reply),
        inputTokens, outputTokens },
    ]);
  }
  files["lifecycle.jsonl"] = lines(events);
  files["review.json"] = lines([{ maximum: 5, decision: "reject" }]);
  files["verify.json"] = lines([{ decision: "accept", maximum: 5 }]);
  damage(files);
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
  return inspect(dir);
}

test("F18 the observer reads both policies in emitted key order and both JSON reply forms", t => {
  const result = observe(t);
  assert.equal(result.requests, 4);
  assert.equal(result.inputTokens, 360);
  assert.equal(result.outputTokens, 72);
  assert.equal(result.slots, 5);
});

test("F18 reject incorrect or unlinked decisions even if metered input and output still match", t => {
  for (const mutate of [
    s => { s.request.current = s.request.original; },
    s => {
      // Every byte and link agrees, but the rejected review computed the wrong available capacity.
      const old = json(s.request.current);
      s.request.current.occupied++;
      for (const turn of s.trace.slice(1)) turn.prompt = turn.prompt.replace(old, json(s.request.current));
    },
    s => { s.trace[3].client = "pi"; },
    s => { s.trace[1].pid = s.trace[0].pid; },
    s => { s.trace[3].session = s.trace[1].session; },
    s => { s.trace[2].grant = s.trace[0].grant; },
    s => { s.trace[1].ticket = s.trace[0].ticket; },
    s => { s.trace[0].attempt = s.trace[1].attempt; },
    s => { s.trace[1].prompt = s.trace[1].prompt.replace('"slots":13', '"slots":5'); },
    s => { s.trace[2].prompt = s.trace[2].prompt.replace('"reject"', '"accept"'); },
    s => { s.trace[3].prompt = s.trace[3].prompt.replace('"slots":5', '"slots":13'); },
    s => { s.trace[1].reply = '{"decision":"accept","maximum":5}'; },
    s => { s.trace[2].reply = s.trace[0].reply; },
    s => { s.trace[2].reply = '{"project":"kit-48","slots":13,"slots":5}'; },
    s => { s.trace[3].reply += " and this is my decision."; },
    s => { s.trace[3].artifact = s.trace[0].artifact; },
    s => { s.trace.reverse(); },
    s => { s.trace.push(s.trace[0]); },
    s => { s.trace.pop(); },
    s => { s.trace[0].inputTokens = 32767; },
    s => { s.trace[1].outputTokens = 1025; },
    s => { s.trace[2].outputTokens = 0; },
    s => { s.files["repair.json"] = s.files["draft.json"]; },
    s => { s.final.artifact = s.trace[0].artifact; },
    s => { s.final.approved = true; },
  ]) assert.throws(() => observe(t, mutate), assert.AssertionError);
});

test("F18 detect detached, missing and additional model evidence", t => {
  for (const damage of [
    files => { files["lifecycle.jsonl"] += files["lifecycle.jsonl"]; },
    files => { files["lifecycle.jsonl"] = files["lifecycle.jsonl"].replace('"pid":400', '"pid":499'); },
    files => { files["lifecycle.jsonl"] = files["lifecycle.jsonl"].replace('"code":0', '"code":1'); },
    files => { files["lifecycle.jsonl"] = files["lifecycle.jsonl"].replace("step_finish", "tool_call"); },
    files => { files["review.reply.json"] = files["verify.reply.json"]; },
    files => { files["verify.json"] = files["review.json"]; },
    files => { delete files["repair.reply.json"]; },
    files => { files["draft.meter.jsonl"] = files["review.meter.jsonl"]; },
    files => { files["repair.meter.jsonl"] = files["repair.meter.jsonl"].replace(/"output":"[a-f0-9]+"/u,
      '"output":"' + hash("altered") + '"'); },
    files => { files["extra.meter.jsonl"] = files["review.meter.jsonl"]; },
    files => { files["verify.meter.jsonl"] += files["verify.meter.jsonl"]; },
    files => { delete files["repair.meter.jsonl"]; },
    files => { files["repair.meter.jsonl"] = files["repair.meter.jsonl"].split("\n")[0]; },
    files => { files["draft.meter.jsonl"] = files["draft.meter.jsonl"].replace('"tools":0', '"tools":1'); },
    files => { files["draft.meter.jsonl"] = files["draft.meter.jsonl"].replace('"inputTokens":90', '"inputTokens":88'); },
    files => { files["verify.meter.jsonl"] = files["verify.meter.jsonl"].replace('"elapsedMs":50', '"elapsedMs":1200000'); },
  ]) assert.throws(() => observe(t, undefined, damage), assert.AssertionError);
});
