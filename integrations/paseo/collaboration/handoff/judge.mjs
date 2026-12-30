import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { taskFromSource } from "../grouping/index.mjs";
import { grade, requests } from "./tasks.mjs";

const digest = data => createHash("sha256").update(data).digest("hex");
const model = "qwen3:4b-instruct-2507-q4_K_M";
const arms = ["native", "managed"];
const init = { model, version: "2.1.150", tools: 0, servers: 0 };
const deadline = 1_200_000;

function hash(value) {
  assert.match(value, /^[0-9a-f]{64}$/);
  assert.notEqual(value, digest(""));
}

function count(value, min = 1, max = Number.MAX_SAFE_INTEGER) {
  assert.ok(Number.isSafeInteger(value) && value >= min && value <= max);
}

function checkControl(control) {
  assert.equal(control.arm, "routes");
  assert.equal(control.phase, "complete");
  assert.equal(control.model, model);
  assert.equal(control.operation, "handoff");
  assert.equal(control.host, "0.23.1");
  assert.equal(control.failure, undefined);
  assert.ok(control.violation && control.denied.length);
  assert.ok(control.denied.every(d => d.method === "POST" && d.route === "/v1/messages" && !d.otherParams));
  assert.deepEqual(control.init, init);
  count(control.launch.pid);
  assert.deepEqual(control.launch, { pid: control.launch.pid, pinned: true, empty: true, strict: true });
  const { prefix, systemHashes } = control.envelope;
  assert.ok(Array.isArray(prefix) && Array.isArray(systemHashes) && systemHashes.length);
  [...prefix, ...systemHashes].forEach(hash);
}

function measure(summary, journal, actors, envelope) {
  const claude = Boolean(envelope);
  assert.equal(summary.model, model);
  assert.equal(summary.ok, true);
  assert.deepEqual(summary.violations, []);
  for (const value of [summary.requests, summary.completed, summary.calls.length]) assert.equal(value, actors.length);
  const rows = [];
  let input = 0, output = 0, spent = 0, end = 0;
  for (const [index, actor] of actors.entries()) {
    const call = summary.calls[index];
    count(call.outputLimit, 1, claude ? 2048 : 4096);
    count(call.outputTokens, 1, call.outputLimit);
    count(call.inputTokens, 1, 32768 - call.outputTokens);
    count(call.elapsedMs, 1, deadline);
    count(call.startedMs, end, deadline - call.elapsedMs);
    end = call.startedMs + call.elapsedMs;
    input += call.inputTokens;
    output += call.outputTokens;
    spent += call.elapsedMs;
    const request = { index, startedMs: call.startedMs, tools: [], outputLimit: call.outputLimit, inputHashes: [actor.input] };
    if (claude) {
      hash(call.requestHash);
      const userHashes = actors.slice(0, index + 1).map((a, i) => i ? [a.input] : [...envelope.prefix, a.input]);
      Object.assign(request, { inputHashes: userHashes.at(-1), userHashes, envelope, requestHash: call.requestHash });
      if (index) request.previous = actors.slice(0, index).map(({ input, output }) => ({ input, output }));
    }
    rows.push({ ...request, phase: "request", violations: [] });
    const response = { ...request, status: 200, inputTokens: call.inputTokens, outputTokens: call.outputTokens };
    if (claude) {
      count(call.cachedTokens, 0, call.inputTokens);
      response.cachedTokens = call.cachedTokens;
      rows.push({ ...response, phase: "usage", violations: [] });
      response.messageHash = actor.assistant;
      response.outputHashes = [actor.output];
    } else response.hasText = true;
    response.outputHash = actor.output;
    rows.push({ ...response, phase: "response", violations: [] });
    assert.deepEqual(call, { ...response, elapsedMs: call.elapsedMs });
    rows.push({ ...call, phase: "closed", violations: [] });
  }
  assert.deepEqual(journal, rows);
  assert.equal(summary.inputTokens, input);
  assert.equal(summary.outputTokens, output);
  return { end, spent };
}

function delivery(row, inbox, reserve) {
  assert.equal(row.overlap, true);
  assert.equal(row.staleRefused, true);
  count(row.duplicates);
  assert.deepEqual(row.acknowledged, ["T2", "T1"]);
  assert.equal(row.settlements.length, 2);
  assert.equal(inbox.length, 2);
  for (const [epoch, turn] of [row.turns[2], row.turns[0]].entries()) {
    const { task, output, artifact } = turn;
    const owner = epoch ? row.peer : row.operator;
    const { notification } = row.settlements[epoch];
    reserve(notification);
    assert.deepEqual(row.settlements[epoch], { task, epoch, artifact, output, owner, notification });
    assert.deepEqual(inbox[epoch], { task, id: notification, recipient: owner, output });
  }
}

function checkTimeline(entries, row, inbox, seen, elapsedMs) {
  const [first, chat, second] = row.turns;
  const expected = [
    { event: "t1-request", input: first.input },
    { event: "chat-queued", message: chat.message },
    { event: "t2-queued", message: second.message },
    { event: "t1-result", output: first.output },
    ...[first, second].map(({ task, output }) => ({ event: "captured", task, output })),
    ...row.settlements.map(({ task, notification }) => ({ event: "settled", task, notification })),
  ];
  if (row.fault) {
    const { before, writer, signal, after } = row.interruption;
    expected.push({ event: "kill", daemon: before, writer },
      { event: "exit", daemon: before, writer, signal }, { event: "reopen", daemon: after });
  }
  for (const { task, id } of inbox) expected.push({ event: "inbox", task, notification: id });
  assert.equal(entries.length, expected.length);
  let previous = 1;
  for (const [index, { seq, id, timestamp, ...observation }] of entries.entries()) {
    assert.equal(seq, index + 1);
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(!seen.has(id), "Repeated timeline event");
    seen.add(id);
    count(timestamp, previous);
    previous = timestamp;
    assert.deepEqual(observation, expected[index]);
  }
  assert.ok(previous - entries[0].timestamp <= elapsedMs + 11);
}

export function validatePair(trials, mode) {
  assert.ok(["control", "crash"].includes(mode));
  assert.equal(trials.length, 2);
  const { control } = trials[0];
  checkControl(control);
  const seen = new Set();
  function reserve(value) {
    hash(value);
    assert.ok(!seen.has(value), "Repeated review identity");
    seen.add(value);
  }
  reserve(control.scope);
  reserve(control.operator);
  const pids = new Set([control.launch.pid]);
  function processId(pid) {
    count(pid);
    assert.ok(!pids.has(pid), "Reused process");
    pids.add(pid);
  }
  const timelineIds = new Set();
  return trials.map(({ row, control: route, inbox, meter, messages, timeline, timing, expected, implement }, i) => {
    const { arm, codex, turns, responses, messages: reviews } = row;
    assert.deepEqual(route, control);
    assert.equal(arm, arms[i]);
    assert.equal(row.phase, "complete");
    assert.equal(row.host, "0.23.1");
    assert.equal(row.operation, "handoff");
    assert.equal(row.model, model);
    assert.equal(row.failure, undefined);
    assert.equal(row.violation, undefined);
    assert.deepEqual(row.denied, []);
    assert.equal(row.fault, mode === "crash");
    if (row.fault) {
      assert.equal(row.interruption.signal, "SIGKILL");
      processId(row.interruption.before);
      processId(row.interruption.after);
      if (arm === "native" || row.interruption.writer !== row.interruption.before) processId(row.interruption.writer);
    } else assert.equal(row.interruption, undefined);
    for (const id of [row.scope, row.operator, row.peer, codex.session, turns[0].session]) reserve(id);
    processId(codex.pid);
    processId(turns[0].pid);
    assert.deepEqual(row.launch, { pid: turns[0].pid, pinned: true, empty: true, strict: true });
    assert.deepEqual(row.init, init);
    for (const name of ["ak:sender", "ak:batch"]) assert.equal(row.events.filter(e => e === name).length, 4);
    const ancillary = ["ak:sender", "ak:batch", "claude.init", "claude.replay"];
    const events = row.events.filter(event => !ancillary.includes(event));
    assert.deepEqual(events.splice(2, 2).sort(), ["ak:input", "ak:reply"]);
    assert.deepEqual(events, [
      "ak:isolated", "ak:wire", "ak:answer", "ak:terminal", "claude.spawn",
      ...turns.flatMap(() => ["claude.input", "claude.assistant", "claude.result"]),
    ]);
    assert.equal(codex.input, digest(implement));
    assert.equal(codex.output, digest(row.proposal));
    assert.deepEqual(turns.map(turn => turn.task), ["T1", "chat", "T2"]);
    for (const actor of [codex, ...turns]) {
      for (const key of ["turn", "item", "message"]) reserve(actor[key]);
      hash(actor.output);
      hash(actor.input);
    }
    for (const [j, turn] of turns.entries()) {
      const { task, body, artifact } = expected[j];
      assert.equal(turn.task, task);
      assert.equal(turn.session, turns[0].session);
      assert.equal(turn.pid, turns[0].pid);
      assert.equal(turn.owner, task === "chat" ? row.peer : row.operator);
      assert.equal(turn.input, digest(body));
      assert.equal(turn.artifact, artifact ? digest(artifact) : undefined);
      assert.equal(typeof turn.reply, "string");
      assert.equal(turn.output, digest(turn.reply));
      reserve(turn.assistant);
    }
    assert.notEqual(turns[0].artifact, turns[2].artifact);
    delivery(row, inbox, reserve);
    const editor = measure(responses, meter, [codex]);
    const reviewer = measure(reviews, messages, turns, control.envelope);
    const clock = /^seconds=(\d+(?:\.\d+)?) maxRSSKiB=(\d+) exit=0\s*$/.exec(timing);
    assert.ok(clock);
    const seconds = Number(clock[1]), maxRSSKiB = Number(clock[2]);
    count(maxRSSKiB);
    assert.ok(seconds <= 1200 && seconds * 1000 + 11 >= editor.end + reviewer.end);
    checkTimeline(timeline, row, inbox, timelineIds, seconds * 1000);
    const requests = responses.requests + reviews.requests;
    const inputTokens = responses.inputTokens + reviews.inputTokens;
    const outputTokens = responses.outputTokens + reviews.outputTokens;
    assert.ok(requests <= 24 && inputTokens <= 262144 && outputTokens <= 32768);
    return { arm, requests, inputTokens, outputTokens, inferenceMs: editor.spent + reviewer.spent,
      seconds, maxRSSKiB, acknowledged: row.acknowledged };
  });
}

function read(path) {
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 1_048_576);
  return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
}

export function verify(out, original, mode) {
  const source = read(original);
  const task = taskFromSource(source);
  const control = JSON.parse(read(join(out, "routes.json")));
  const trials = arms.map(arm => {
    const dir = join(out, arm);
    assert.ok(lstatSync(dir).isDirectory());
    const file = name => read(join(dir, name));
    const lines = name => file(name).trimEnd().split("\n").map(line => JSON.parse(line));
    const row = JSON.parse(file("pair.json"));
    assert.deepEqual(JSON.parse(file("routes.json")), control);
    return { row, control, timing: file("pair.time"), meter: lines("meter.jsonl"),
      messages: lines("messages.jsonl"), inbox: lines("inbox.jsonl"), timeline: lines("timeline.jsonl"),
      expected: requests(source, row.proposal), implement: task.implement };
  });
  const results = validatePair(trials, mode);
  for (const { row } of trials) {
    grade(source, row.proposal, row.turns);
    const score = task.grade(row.proposal, row.turns[0].reply);
    assert.equal(score.correct, 36);
    assert.equal(score.reviewPassed, true);
  }
  return { model, task: "G2 handoff", mode, results };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  assert.equal(process.argv.length, 5);
  console.log(JSON.stringify(verify(...process.argv.slice(2))));
}
