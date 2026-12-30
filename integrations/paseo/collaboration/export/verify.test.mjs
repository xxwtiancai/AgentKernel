import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { seed, implement, edit, review, addRegression, revise, confirm, grade } from "./index.mjs";
import { baseline, digest } from "./source.mjs";
import { verify, validatePair, readArm } from "./verify.mjs";

const model = "qwen3:4b-instruct-2507-q4_K_M";
const first = String.raw`const cells = [id, note, tail];
const quote = /[",]/.test(text);
const escaped = text.replace(/"/g, '""');`;
const fix = first.replace('[",]', '[",\\r\\n]');
const request = JSON.stringify({ decision: "request_changes", note: "one\ntwo", quote: true });
const approval = JSON.stringify({ before: "request_changes", after: "approve", quote: true });
const roles = ["codex", "claude", "codex", "claude"];
const tasks = ["implement", "review", "revise", "confirm"];

function write(dir, name, data) {
  writeFileSync(join(dir, name), JSON.stringify(data) + "\n");
}

function meter(dir, turn, previous, envelope) {
  const claude = turn.provider === "claude";
  const inputHashes = claude && !previous ? [...envelope.prefix, turn.input] : [turn.input];
  const call = { index: 0, startedMs: 3, tools: [], outputLimit: 2048, inputHashes };
  const frames = [];
  if (claude) {
    const userHashes = previous ? [[...envelope.prefix, previous.input], [turn.input]] : [inputHashes];
    Object.assign(call, { envelope, requestHash: digest(turn.turn), userHashes });
    if (previous) call.previous = { input: previous.input, output: previous.output };
  }
  const save = phase => frames.push(JSON.stringify({ ...call, phase, violations: [] }));
  save("request");
  Object.assign(call, { status: 200, inputTokens: 20, outputTokens: 7 });
  if (claude) {
    call.cachedTokens = 2;
    save("usage");
    Object.assign(call, { messageHash: turn.assistant, outputHashes: [turn.output] });
  } else call.hasText = true;
  call.outputHash = turn.output;
  save("response");
  call.elapsedMs = 100;
  save("closed");
  writeFileSync(join(dir, claude ? "messages.jsonl" : "meter.jsonl"), frames.join("\n") + "\n");
  write(dir, "usage.json", { model, requests: 1, completed: 1, inputTokens: 20, outputTokens: 7,
    calls: [call], ok: true, violations: [] });
}

function sample(out, arm) {
  const dir = join(out, arm);
  mkdirSync(dir);
  const id = text => digest(arm + "-" + text);
  const envelope = { prefix: [digest("prefix")], systemHashes: [digest("system")] };
  const row = { model, arm, phase: "complete", operation: "export", denied: [], scope: id("scope"),
    operator: id("operator"), turns: [], records: [] };
  const initial = seed(dir);
  const git = (...args) => execFileSync("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd: dir, env: { HOME: dir, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" }, encoding: "utf8",
  });
  git("init", "--quiet");
  git("add", "--", "export.mjs", "public.test.mjs");
  row.tree = git("write-tree").trim();
  row.initial = initial;
  const prompts = [implement(dir)];
  const proposal = edit(dir, first);
  prompts.push(review(dir));
  row.review = addRegression(dir, request);
  const { reference } = row.review;
  prompts.push(revise(dir));
  const final = edit(dir, fix);
  row.revision = final;
  prompts.push(confirm(dir));
  const artifacts = [initial, proposal, reference, final];
  const replies = [first, request, fix, approval];
  row.grade = grade(dir, approval);
  for (const [i, task] of tasks.entries()) {
    const provider = roles[i];
    const turn = { provider, task, session: id(provider), pid: (arm === "native" ? 10 : 20) + i % 2,
      turn: id("turn-" + i), item: id("item-" + i), message: id("message-" + i),
      input: digest(prompts[i]), output: digest(replies[i]), reply: replies[i] };
    if (provider === "claude") turn.assistant = id("assistant-" + i);
    row.turns.push(turn);
    if (arm === "managed") row.records.push({ task, id: turn.message, artifact: artifacts[i], output: turn.output,
      attempt: id("attempt-" + i), grant: id("grant-" + i), invocation: id("invocation-" + i) });
    mkdirSync(join(dir, task));
    meter(join(dir, task), turn, row.turns[i - 2], envelope);
  }
  row.launch = { pid: row.turns[1].pid, pinned: true, empty: true, strict: true };
  row.init = { model, version: "2.1.150", tools: 0, servers: 0 };
  for (const { task, provider, reply, ...proof } of row.turns.slice(2)) row[provider] = proof;
  write(dir, "routes.json", { envelope, init: row.init, phase: "complete", violation: "denied",
    denied: [{ method: "POST", route: "/v1/messages" }] });
  write(dir, "pair.json", row);
  writeFileSync(join(dir, "pair.time"), "seconds=1.20 maxRSSKiB=1024 exit=0\n");
  git("add", "--intent-to-add", "--", "regression.json");
  writeFileSync(join(dir, "change.patch"), git("diff", "--", "export.mjs", "regression.json"));
}

function fixture(t) {
  const out = mkdtempSync(join(tmpdir(), "c02-verify-"));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  for (const arm of ["native", "managed"]) sample(out, arm);
  return out;
}

test("Replay four independently recorded turns per arm and check the actual worktree bytes", t => {
  const out = fixture(t);
  const verdict = verify(out);
  assert.deepEqual(verdict.results.map(r => r.requests), [4, 4]);
  assert.deepEqual(verdict.results.map(r => r.managedReceipts), [0, 4]);
});

test("Reject quota, provenance, envelope, phase, task and binding corruptions before scoring", t => {
  const out = fixture(t);
  const good = ["native", "managed"].map(arm => readArm(out, arm));
  validatePair(good);
  for (const mutate of [
    (a, b) => { b.row.scope = a.row.scope; },
    (a, b) => { b.row.tree = digest("other-worktree"); },
    (a, b) => { b.row.launch.empty = false; },
    (a, b) => { b.row.init.servers = 1; },
    (a, b) => { b.row.codex.pid++; },
    (a, b) => { b.row.revision = a.row.initial; },
    (a, b) => { b.timing = "seconds=1221 maxRSSKiB=1024 exit=0"; },
    (a, b) => { b.row.operator = a.row.operator; },
    (a, b) => { b.row.turns[0].pid = b.row.turns[2].pid = a.row.turns[0].pid; },
    (a, b) => { b.row.turns[1].session = b.row.turns[3].session = a.row.turns[1].session; },
    (a, b) => { b.row.turns[2].session = digest("replaced"); },
    (a, b) => { b.row.turns[3].item = b.row.turns[1].item; },
    (a, b) => { b.row.turns[1].reply = "{}"; },
    (a, b) => { b.row.turns[1].message = a.row.turns[3].message; },
    (a, b) => { b.row.turns[2].turn = b.row.turns[1].turn; },
    (a, b) => { b.row.turns[2].task = "confirm"; },
    (a, b) => { b.row.records.reverse(); },
    (a, b) => { b.row.records[2].artifact = b.row.grade.initial; },
    (a, b) => { b.row.records[3].grant = b.row.records[0].grant; },
    (a, b) => { b.row.records[0].output = b.row.records[1].output; },
    (a, b) => { b.row.records.pop(); },
    (a, b) => { b.measurements[0].usage.outputTokens++; },
    (a, b) => { b.measurements[2].journal[0].inputHashes.pop(); },
    (a, b) => { b.measurements[3].journal[1].inputTokens++; },
    (a, b) => { b.measurements[3].journal.pop(); },
    (a, b) => { b.measurements[3].usage.calls[0].previous.output = digest("unverified"); },
    (a, b) => { b.measurements[2].usage.calls[0].tools.push({}); },
    (a, b) => { b.measurements[1].usage.calls[0].inputTokens = 32768; },
    (a, b) => { b.measurements[2].usage.requests = 25; },
    (a, b) => { b.measurements[0].usage.model = "other"; },
    (a, b) => { b.patch = b.patch.replace("const cells", "const changed"); },
  ]) {
    const changed = structuredClone(good);
    mutate(...changed);
    assert.throws(() => validatePair(changed));
  }
});

test("A passing grade cannot replace a missing change or a different stored proposal", t => {
  const out = fixture(t);
  const dir = join(out, "native");
  const saved = readFileSync(join(dir, "proposal.mjs"));
  writeFileSync(join(dir, "proposal.mjs"), baseline);
  assert.throws(() => verify(out));
  writeFileSync(join(dir, "proposal.mjs"), saved);
  const row = JSON.parse(readFileSync(join(dir, "pair.json"), "utf8"));
  row.grade.planted = true;
  write(dir, "pair.json", row);
  assert.throws(() => verify(out));
});
