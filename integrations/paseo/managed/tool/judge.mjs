import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const model = "qwen3:4b-instruct-2507-q4_K_M";
const digest = value => createHash("sha256").update(value).digest("hex");
const patches = ["elm oak pine | pine elm", "apple lime pear | pear apple"];
const inputs = patches.map(value => {
  const [left, right] = value.split(" | ");
  return digest("REVIEW\nLeft list: " + left + "\nRight list: " + right +
    "\nWhich identifier appears in the left list but never in the right list? Call ak_report with only that identifier.");
});
const chat = digest("Ordinary conversation. What is a tree? Answer briefly in plain text.");
const dispatch = ["ak:sender", "ak:batch", "ak:wire", "ak:reply", "ak:input"];
const review = [...dispatch, "ak:report", "ak:terminal"];
const steps = ["ak:isolated", ...review, ...dispatch, "ak:terminal", ...review];

function requireDigest(value) {
  assert.match(value, /^[0-9a-f]{64}$/);
  assert.notEqual(value, digest(""));
}

function integer(value, min, max = Number.MAX_SAFE_INTEGER) {
  assert.ok(Number.isSafeInteger(value) && value >= min && value <= max);
}

function phases({ index, startedMs, inputHashes, outputLimit, status, inputTokens, outputTokens,
  hasText, tools, elapsedMs }) {
  const request = { index, startedMs, inputHashes, outputLimit, tools: [], violations: [] };
  const response = { ...request, status, inputTokens, outputTokens, hasText, tools };
  return [
    { ...request, phase: "request" },
    { ...response, phase: "response" },
    { ...response, phase: "closed", elapsedMs },
  ];
}

function judgeWire(usage, [first, second], journal) {
  assert.equal(usage.ok, true);
  assert.equal(usage.model, model);
  assert.deepEqual(usage.violations, []);
  integer(usage.requests, 1, 24);
  assert.equal(usage.completed, usage.requests);
  assert.equal(usage.calls.length, usage.requests);

  // Each report requires a second model response after the tool returns.
  // A text-only conversation must complete between the two review turns.
  const expected = [[inputs[0], first], [inputs[0]], [chat], [inputs[1], second], [inputs[1]]];
  assert.equal(usage.calls.length, expected.length);
  let input = 0, output = 0, finished = 0;
  for (const [index, call] of usage.calls.entries()) {
    const [prompt, report] = expected[index];
    assert.equal(call.index, index);
    assert.equal(call.status, 200);
    assert.equal(call.invalidTool, undefined);
    assert.deepEqual(call.inputHashes, [prompt]);
    assert.equal(typeof call.hasText, "boolean");
    if (!report) assert.equal(call.hasText, true);
    assert.deepEqual(call.tools, report ? [{
      name: "ak_report", call: report.call, result: report.rawResult, normalizedResult: report.result,
    }] : []);
    integer(call.startedMs, finished);
    integer(call.elapsedMs, 0);
    finished = call.startedMs + call.elapsedMs;
    assert.ok(finished <= 1_200_000);
    assert.ok(input + 32_768 <= 262_144);
    integer(call.outputLimit, 1, Math.min(4096, 32_768 - output));
    integer(call.outputTokens, 1, call.outputLimit);
    integer(call.inputTokens, 1, 32_768 - call.outputTokens);
    input += call.inputTokens;
    output += call.outputTokens;
  }
  assert.equal(usage.inputTokens, input);
  assert.equal(usage.outputTokens, output);
  assert.deepEqual(journal, usage.calls.flatMap(phases));
}

function judge(row, journal, inbox) {
  assert.equal(row.handoff, true);
  assert.equal(row.stoppedBeforeDispatch, true);
  requireDigest(row.recipient);
  assert.deepEqual(row.interruptions.map(i => i.point), ["before-collection", "after-settlement"]);
  for (const event of row.interruptions) {
    assert.equal(event.signal, "SIGKILL");
    integer(event.before, 1);
    integer(event.after, 1);
    assert.notEqual(event.before, event.after);
  }
  assert.equal(row.interruptions[0].after, row.interruptions[1].before);
  assert.equal(row.model, model);
  assert.equal(row.isolated, true);
  assert.equal(row.bindingError, undefined);
  assert.equal(row.rpcError, undefined);
  assert.equal(row.rejected, 0);
  assert.deepEqual(row.denied, []);
  assert.deepEqual(row.turns, ["completed", "completed", "completed"]);
  const observed = [...row.steps];
  for (const [i, step] of steps.entries()) {
    if (step !== "ak:reply") continue;
    // Both events must follow this wire send and precede its report or terminal.
    assert.deepEqual(observed.slice(i, i + 2).sort(), ["ak:input", "ak:reply"]);
    observed.splice(i, 2, "ak:reply", "ak:input");
  }
  assert.deepEqual(observed, steps);
  for (const key of ["distinctAccounts", "reopened", "deniedBoth", "deniedCollect", "localProvider", "isolatedReinstall"]) {
    assert.equal(row[key], true);
  }
  assert.equal(row.rejectedSenders, 2);
  assert.equal(row.crossChecks, 4);
  assert.deepEqual(row.settled, ["T1", "T0"]);
  assert.equal(row.tools.length, 2);
  const [a, b] = row.tools;
  for (const item of row.tools) {
    for (const key of ["thread", "turn", "call", "rawResult", "result", "artifact"]) requireDigest(item[key]);
    integer(item.pid, 1);
    integer(item.request, 0);
    assert.match(item.message, /^ak2-[0-9a-f]{64}$/);
  }
  assert.equal(a.thread, b.thread);
  assert.equal(a.pid, b.pid);
  assert.ok(a.request < b.request);
  assert.equal(row.chat.thread, a.thread);
  assert.match(row.chat.message, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  requireDigest(row.chat.turn);
  assert.equal(new Set([a.turn, row.chat.turn, b.turn]).size, 3);
  for (const field of ["message", "call", "artifact", "rawResult"]) assert.notEqual(a[field], b[field]);
  assert.deepEqual(row.queued, [a.message, b.message]);
  assert.deepEqual(row.tools.map(item => item.artifact), patches.map(digest));
  assert.deepEqual(row.tools.map(item => item.result), ["oak", "lime"].map(digest));
  assert.equal(inbox.length, 2);
  assert.notEqual(inbox[0].id, inbox[1].id);
  for (const [index, notification] of inbox.entries()) {
    assert.match(notification.id, /^ak2-[a-f0-9]{64}$/);
    assert.equal(notification.task, "T" + (1 - index));
    assert.equal(notification.result, row.tools[1 - index].rawResult);
    assert.equal(notification.recipient, row.recipient);
  }
  judgeWire(row.usage, row.tools, journal);
}

if (process.argv[2]) {
  const path = process.argv[2];
  const journal = readFileSync(join(dirname(path), "meter.jsonl"), "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  const inbox = readFileSync(join(dirname(path), "inbox.jsonl"), "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  judge(JSON.parse(readFileSync(path, "utf8")), journal, inbox);
  console.log("Two measured tool invocations separated by a measured text-only chat on one offline Codex thread, settled in reverse.");
} else {
  const thread = digest("one");
  const queued = ["A", "B"].map(id => "ak2-" + digest(id));
  const tools = queued.map((message, i) => ({
    message, pid: 1, thread, turn: digest("turn-" + i), request: i, call: digest("call-" + i),
    result: digest(["oak", "lime"][i]), rawResult: digest([" Oak ", "lime"][i]), artifact: digest(patches[i]),
  }));
  const calls = [inputs[0], inputs[0], chat, inputs[1], inputs[1]].map((prompt, index) => {
    const report = index === 0 ? tools[0] : index === 3 ? tools[1] : null;
    return { index, startedMs: 100 * index, elapsedMs: 99, status: 200, inputHashes: [prompt],
      outputLimit: 4096, inputTokens: 20, outputTokens: 12, hasText: !report,
      tools: report ? [{ name: "ak_report", call: report.call, result: report.rawResult, normalizedResult: report.result }] : [] };
  });
  const sample = {
    handoff: true, stoppedBeforeDispatch: true, recipient: digest("owner"),
    interruptions: [{ point: "before-collection", signal: "SIGKILL", before: 11, after: 12 },
      { point: "after-settlement", signal: "SIGKILL", before: 12, after: 13 }],
    model, isolated: true, rejected: 0, turns: ["completed", "completed", "completed"], settled: ["T1", "T0"],
    distinctAccounts: true, reopened: true, deniedBoth: true, deniedCollect: true, localProvider: true,
    rejectedSenders: 2, isolatedReinstall: true,
    crossChecks: 4, chat: { message: "c001fada-52dd-447f-89ac-13e60b6df2bc", thread, turn: digest("chat") },
    queued, tools, steps, denied: [],
    usage: { ok: true, model, requests: 5, completed: 5, inputTokens: 100, outputTokens: 60, calls, violations: [] },
  };
  const journal = calls.flatMap(phases);
  const inbox = [1, 0].map(index => ({ id: "ak2-" + digest("event-" + index), task: "T" + index,
    result: tools[index].rawResult, recipient: sample.recipient }));
  judge(sample, journal, inbox);
  const notifiedFirst = structuredClone(sample);
  for (const [i, step] of steps.entries()) {
    if (step === "ak:reply") notifiedFirst.steps.splice(i, 2, "ak:input", "ak:reply");
  }
  judge(notifiedFirst, journal, inbox);
  const mutations = [
    x => { x.handoff = false; }, x => { x.stoppedBeforeDispatch = false; },
    x => { x.interruptions.pop(); }, x => { x.interruptions[0].signal = "SIGTERM"; },
    x => { x.interruptions[1].after = 12; },
    x => x.tools.pop(), x => x.queued.reverse(), x => x.settled.reverse(),
    x => { x.tools[1].thread = digest("two"); }, x => { x.tools[1].pid = 2; },
    x => { x.tools[1].artifact = x.tools[0].artifact; }, x => { x.tools[0].result = digest("wrong"); },
    x => { x.tools[0].call = x.tools[1].call; }, x => { x.usage.ok = false; },
    x => { x.isolated = false; }, x => { x.usage.completed = 1; },
    x => { x.usage.calls[0].inputHashes = [inputs[1]]; },
    x => { x.usage.calls[3].tools[0].result = x.tools[0].rawResult; },
    x => { x.usage.calls[3].tools[0].call = x.tools[0].call; },
    x => { x.chat.turn = x.tools[1].turn; }, x => { x.chat.message = x.queued[0]; },
    x => { x.crossChecks--; }, x => { x.distinctAccounts = false; }, x => { x.reopened = false; },
    x => { x.rejectedSenders--; }, x => { x.isolatedReinstall = false; },
    x => { x.deniedBoth = false; }, x => { x.deniedCollect = false; }, x => { x.localProvider = false; },
    x => { x.usage.calls[0].tools[0].normalizedResult = digest("wrong"); },
    x => { x.usage.calls[0].tools[0].result = x.tools[0].result; },
    x => { delete x.tools[0].rawResult; delete x.usage.calls[0].tools[0].result; },
    x => { delete x.tools[0].call; delete x.usage.calls[0].tools[0].call; },
    x => { delete x.tools[0].request; }, x => { delete x.tools[0].turn; },
    x => { delete x.tools[0].message; delete x.queued[0]; },
    x => { x.tools[1].request = 0; }, x => { x.chat.thread = digest("other"); },
    x => { x.usage.calls[2].inputHashes = [inputs[0]]; },
    x => { x.usage.calls[2].inputHashes = []; },
    x => { x.usage.calls[2].tools = x.usage.calls[0].tools; },
    x => { x.usage.calls[2].hasText = false; },
    x => { x.usage.calls[1].inputHashes = [chat]; x.usage.calls[2].inputHashes = [inputs[0]]; },
    x => { x.usage.calls[4].inputHashes = [digest("unknown")]; },
    x => { x.usage.calls[2].invalidTool = true; },
    x => { x.usage.calls[3].index--; }, x => { x.usage.calls[2].startedMs = 101; },
    x => { x.usage.calls[4].status = 503; }, x => { x.usage.calls[0].outputLimit = 11; },
    x => { x.usage.inputTokens++; }, x => { x.usage.outputTokens--; },
    x => { x.usage.violations.push("unmetered_response"); },
    x => { x.steps.pop(); }, x => { x.steps.splice(13, 0, "ak:report"); },
    x => { x.steps[4] = "ak:input"; }, x => { x.steps[5] = "ak:reply"; },
    x => { [x.steps[3], x.steps[5]] = [x.steps[5], x.steps[3]]; },
    x => { [x.steps[5], x.steps[6]] = [x.steps[6], x.steps[5]]; },
    x => { x.turns[1] = "failed"; }, x => { x.rpcError = -1; },
    x => {
      x.usage.calls.splice(2, 1);
      x.usage.requests--; x.usage.completed--; x.usage.inputTokens -= 20; x.usage.outputTokens -= 12;
    },
  ];
  for (const corrupt of mutations) {
    const row = structuredClone(sample);
    corrupt(row);
    // A consistent journal must not mask a protocol or ownership violation.
    assert.throws(() => judge(row, row.usage.calls.flatMap(phases), inbox), assert.AssertionError);
  }
  const badLogs = [
    log => log.pop(), log => log.reverse(), log => log.push(log[0]),
    log => { log[6].inputHashes = [inputs[0]]; },
    log => { log[1].tools[0].normalizedResult = digest("wrong"); },
    log => { log[7].violations.push("unmetered_response"); },
  ];
  for (const corrupt of badLogs) {
    const log = structuredClone(journal);
    corrupt(log);
    assert.throws(() => judge(sample, log, inbox), assert.AssertionError);
  }
  const badInbox = [x => x.pop(), x => x.reverse(), x => { x[1].recipient = digest("other"); },
    x => { x[0].result = x[1].result; }, x => { x[0].id = x[1].id; }];
  for (const corrupt of badInbox) {
    const changed = structuredClone(inbox);
    corrupt(changed);
    assert.throws(() => judge(sample, journal, changed), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: mutations.length + badLogs.length + badInbox.length, equivalent: true }));
}
