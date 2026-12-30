import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { validatePair } from "./judge.mjs";

const digest = text => createHash("sha256").update(text).digest("hex");
const model = "qwen3:4b-instruct-2507-q4_K_M";
const envelope = { prefix: [digest("prefix")], systemHashes: [digest("system")] };

function measured(turns, journal, claude) {
  const calls = turns.map((turn, index) => {
    const call = { index, startedMs: 10 + index * 20, tools: [], outputLimit: 2048, inputHashes: [turn.input] };
    if (claude) {
      call.envelope = envelope;
      call.requestHash = digest(turn.turn);
      call.userHashes = turns.slice(0, index + 1).map((t, i) => i ? [t.input] : [...envelope.prefix, t.input]);
      call.inputHashes = call.userHashes.at(-1);
      if (index) call.previous = turns.slice(0, index).map(t => ({ input: t.input, output: t.output }));
    }
    const save = phase => journal.push(structuredClone({ ...call, phase, violations: [] }));
    save("request");
    Object.assign(call, { status: 200, inputTokens: 32, outputTokens: 5 });
    if (claude) {
      call.cachedTokens = 1;
      save("usage");
      call.messageHash = turn.assistant;
      call.outputHashes = [turn.output];
    } else call.hasText = true;
    call.outputHash = turn.output;
    save("response");
    call.elapsedMs = 15;
    save("closed");
    return call;
  });
  return { model, calls, requests: calls.length, completed: calls.length, inputTokens: 32 * calls.length,
    outputTokens: 5 * calls.length, ok: true, violations: [] };
}

function sample(arm, fault) {
  const id = key => digest(arm + "-" + key);
  const pid = arm === "native" ? 100 : 200;
  const actor = key => ({ item: id("item-" + key), turn: id("turn-" + key), message: id("message-" + key) });
  const operator = id("origin"), peer = id("successor");
  const proposal = "test proposal";
  const codex = { ...actor("editor"), session: id("editor"), pid, input: digest("implement"), output: digest(proposal) };
  const expected = [
    { task: "T1", body: "inspect the new version", artifact: Buffer.from(proposal) },
    { task: "chat", body: "unrelated user request" },
    { task: "T2", body: "inspect the old version", artifact: Buffer.from("original") },
  ];
  const turns = expected.map(({ task, body, artifact }) => {
    const reply = "synthetic reply for " + task;
    return { ...actor(task), pid: pid + 1, session: id("reviewer"), assistant: id("response-" + task),
      input: digest(body), output: digest(reply), task, reply, owner: task === "chat" ? peer : operator,
      ...(artifact && { artifact: digest(artifact) }) };
  });
  const settlements = [turns[2], turns[0]].map(({ task, output, artifact }, epoch) =>
    ({ task, output, artifact, epoch, owner: epoch ? peer : operator, notification: id("mail-" + task) }));
  const inbox = settlements.map(({ task, notification, owner, output }) =>
    ({ task, id: notification, recipient: owner, output }));
  const meter = [], messages = [];
  const init = { model, version: "2.1.150", tools: 0, servers: 0 };
  const control = { arm: "routes", phase: "complete", model, host: "0.23.1", operation: "handoff",
    envelope, init, launch: { pid: 30, pinned: true, strict: true, empty: true },
    denied: [{ method: "POST", route: "/v1/messages", beta: true, otherParams: 0 }],
    violation: "authentication", operator: digest("control"), scope: digest("route-scope") };
  const row = { arm, model, proposal, codex, turns, operator, peer, scope: id("scope"), denied: [], init,
    events: ["ak:isolated", "ak:sender", "ak:batch", "ak:wire", "ak:reply", "ak:input", "ak:answer", "ak:terminal",
      "claude.spawn", ...turns.flatMap(() => ["ak:sender", "ak:batch", "claude.input", "claude.init",
        "claude.replay", "claude.assistant", "claude.result"])],
    host: "0.23.1", operation: "handoff", phase: "complete", fault, overlap: true, staleRefused: true,
    launch: { pid: pid + 1, pinned: true, strict: true, empty: true }, settlements, duplicates: 2,
    acknowledged: ["T2", "T1"], responses: measured([codex], meter, false), messages: measured(turns, messages, true),
    ...(fault && { interruption: { before: pid + 2, after: pid + 3, writer: pid + 4, signal: "SIGKILL" } }) };
  const timeline = [
    { event: "t1-request", input: turns[0].input },
    { event: "chat-queued", message: turns[1].message },
    { event: "t2-queued", message: turns[2].message },
    { event: "t1-result", output: turns[0].output },
    { event: "captured", task: "T1", output: turns[0].output },
    { event: "captured", task: "T2", output: turns[2].output },
    { event: "settled", task: "T2", notification: settlements[0].notification },
    { event: "settled", task: "T1", notification: settlements[1].notification },
    ...(fault ? [
      { event: "kill", daemon: pid + 2, writer: pid + 4 },
      { event: "exit", daemon: pid + 2, writer: pid + 4, signal: "SIGKILL" },
      { event: "reopen", daemon: pid + 3 },
    ] : []),
    { event: "inbox", task: "T2", notification: inbox[0].id },
    { event: "inbox", task: "T1", notification: inbox[1].id },
  ].map((event, index) => ({ seq: index + 1, id: randomUUID(), timestamp: 1000 + index, ...event }));
  return { row, control, meter, messages, inbox, timeline, timing: "seconds=2.2 maxRSSKiB=1000 exit=0\n",
    expected, implement: "implement" };
}

const pair = (fault = true) => ["native", "managed"].map(arm => sample(arm, fault));

test("Synthetic controls count every real interface required for a clean or interrupted pair", () => {
  for (const mode of ["control", "crash"]) {
    const result = validatePair(pair(mode === "crash"), mode);
    assert.deepEqual(result.map(r => [r.arm, r.requests, r.inputTokens, r.outputTokens]),
      [["native", 4, 128, 20], ["managed", 4, 128, 20]]);
  }
  assert.throws(() => validatePair(pair(false), "crash"));
  assert.throws(() => validatePair(pair(), "control"));
  assert.throws(() => validatePair(pair(), "other"));
  const clean = pair(false);
  clean[0].row.interruption = { signal: "SIGKILL", before: 10, after: 11 };
  assert.throws(() => validatePair(clean, "control"));
});

test("Codex input and reply may arrive in either order within a single turn", () => {
  const trials = pair();
  const events = trials[0].row.events;
  events.splice(4, 2, "ak:input", "ak:reply");
  validatePair(trials, "crash");
  events[4] = "ak:reply";
  assert.throws(() => validatePair(trials, "crash"));
  events.splice(4, 3, "ak:input", "ak:answer", "ak:reply");
  assert.throws(() => validatePair(trials, "crash"));
});

test("Swapping observations or dropping the crash cannot satisfy a declared overlap and restart", () => {
  const good = pair();
  for (const damage of [
    a => { delete a.timeline; },
    a => { a.timeline.pop(); },
    a => { a.timeline[0].input = a.row.turns[2].input; },
    a => { a.timeline[2].message = a.row.turns[0].message; },
    a => { a.timeline[3].output = a.row.turns[2].output; },
    a => { a.timeline[4].output = a.row.turns[1].output; },
    a => { a.timeline[5].task = "T1"; },
    a => { a.timeline[6].notification = a.inbox[1].id; },
    a => { a.timeline[8].daemon = a.row.codex.pid; },
    a => { a.timeline[9].signal = "SIGTERM"; },
    a => { a.timeline[10].daemon = a.row.interruption.before; },
    a => { a.timeline[11].notification = a.inbox[1].id; },
    a => { a.timeline[12].id = a.timeline[0].id; },
    a => { a.timeline[3].seq++; },
    a => { a.timeline[3].timestamp = 0; },
    a => { a.timeline[9].timestamp = a.timeline[6].timestamp; },
    a => { a.timeline[12].timestamp += 3000; },
    a => { a.timeline.splice(8, 3); },
    a => { a.timeline[8].event = "exit"; },
    a => { a.timeline[9].writer++; },
    a => { a.timeline[9].unknown = true; },
    a => { delete a.row.interruption.writer; },
    a => { a.timeline[8].writer = a.timeline[9].writer = a.row.interruption.writer = a.row.interruption.before; },
    (a, b) => { a.timeline[1].id = b.timeline[1].id; },
  ]) {
    const [a, b] = structuredClone(good);
    damage(a, b);
    assert.throws(() => validatePair([a, b], "crash"), String(damage));
  }
});

test("A managed daemon may host its own writer but an uninterrupted run cannot stand in for a crash", () => {
  const trials = pair();
  const [, b] = trials;
  b.timeline[8].writer = b.timeline[9].writer = b.row.interruption.writer = b.row.interruption.before;
  validatePair(trials, "crash");
  const control = pair(false);
  for (const [index, trial] of control.entries()) {
    trial.row.fault = true;
    trial.row.interruption = trials[index].row.interruption;
  }
  assert.throws(() => validatePair(control, "crash"));
});

test("Contiguous sequence numbers cannot hide a late submission or a misplaced interruption", () => {
  for (const [left, right] of [[2, 3], [6, 7], [7, 8], [9, 10], [10, 11]]) {
    const trials = pair();
    const { timeline } = trials[1];
    const swap = (a, b) => ({ ...b, id: a.id, seq: a.seq, timestamp: a.timestamp });
    const a = timeline[left], b = timeline[right];
    timeline[left] = swap(a, b);
    timeline[right] = swap(b, a);
    assert.throws(() => validatePair(trials, "crash"));
  }
});

test("A completed row cannot replace distinct actors, genuine route denial or per-device receipts", () => {
  const good = pair();
  for (const damage of [
    (b, a) => { b.row.operator = a.row.peer; },
    (b, a) => { b.row.scope = a.row.scope; },
    (b, a) => { b.row.codex.session = a.row.codex.session; },
    (b, a) => { b.row.codex.pid = a.row.codex.pid; },
    (b, a) => { b.row.turns[2].item = a.row.turns[0].item; },
    b => { delete b.row.peer; },
    b => { b.row.peer = b.row.operator; },
    b => { b.row.turns[0].owner = b.row.peer; },
    b => { b.row.turns[1].owner = b.row.operator; },
    b => { b.row.turns[2].session = b.row.codex.session; },
    b => { b.row.turns[1].message = b.row.turns[0].message; },
    b => { b.row.turns[1].artifact = b.row.turns[0].artifact; },
    b => { b.row.turns[0].pid = b.row.codex.pid; },
    b => { b.row.turns[1].reply = "unmetered"; },
    b => { b.row.turns[1].input = b.row.turns[0].input; },
    b => { b.row.turns[2].assistant = b.row.turns[0].assistant; },
    b => { b.row.turns[0].artifact = b.row.turns[2].artifact; },
    b => { b.row.proposal = "another revision"; },
    b => { b.row.overlap = false; },
    b => { b.row.events.push("claude.input"); },
    b => { b.row.events.reverse(); },
    b => { b.row.staleRefused = false; },
    b => { b.row.duplicates = 0; },
    b => { b.row.interruption.after = b.row.interruption.before; },
    b => { b.row.interruption.signal = "SIGTERM"; },
    b => { delete b.row.interruption; },
    b => { b.row.settlements.reverse(); },
    b => { b.row.settlements[1].epoch = 0; },
    b => { b.row.settlements[1].owner = b.inbox[1].recipient = b.row.operator; },
    b => { b.row.settlements[1].notification = b.inbox[1].id = b.inbox[0].id; },
    b => { b.row.settlements[0].output = b.inbox[0].output = b.row.turns[1].output; },
    b => { b.row.acknowledged.pop(); },
    b => { b.inbox[1].id = digest("invented"); },
    b => { b.inbox.push(b.inbox[0]); },
    b => { b.row.launch.pinned = false; },
    b => { b.row.failure = {}; },
    b => { b.row.violation = "timeout"; },
    b => { delete b.control.violation; },
    b => { b.control.denied = []; },
    b => { b.control.denied[0].route = "/other"; },
    b => { b.control.phase = "startup"; },
  ]) {
    const [a, b] = structuredClone(good);
    damage(b, a);
    assert.throws(() => validatePair([a, b], "crash"), String(damage));
  }
});

test("Reject corrupted journals, usage, histories, timing and excess work even with successful business results", () => {
  for (const damage of [
    b => { b.messages.pop(); },
    b => { b.messages[1].inputTokens++; },
    b => { b.meter[0].inputHashes[0] = digest("unobserved"); },
    b => { b.messages[3].violations.push("unexpected_route"); },
    b => { b.row.responses.inputTokens++; },
    b => { b.row.messages.outputTokens++; },
    b => { b.row.messages.completed--; },
    b => { b.row.messages.model = "other"; },
    b => { b.row.messages.violations.push("budget_closed"); },
    b => { b.row.messages.calls[0].tools.push("other"); },
    b => { b.row.messages.calls[0].inputTokens = 32768; },
    b => { b.row.messages.calls[1].previous[0].output = digest("invented"); },
    b => { b.row.messages.calls[2].userHashes.pop(); },
    b => { b.row.messages.calls[2].envelope = { prefix: [], systemHashes: [] }; },
    b => { b.row.messages.calls[2].elapsedMs = -1; },
    b => {
      b.row.messages.calls[1].startedMs = 20;
      for (const entry of b.messages.slice(4, 8)) entry.startedMs = 20;
    },
    b => { b.timing = "seconds=1200.01 maxRSSKiB=1100 exit=0"; },
    b => { b.timing = "seconds=0.01 maxRSSKiB=1100 exit=0"; },
    b => { b.timing = "seconds=120 maxRSSKiB=0 exit=0"; },
    b => { b.timing = "seconds=120 maxRSSKiB=1100 exit=1"; },
  ]) {
    const trials = pair();
    damage(trials[1]);
    assert.throws(() => validatePair(trials, "crash"), String(damage));
  }
});
