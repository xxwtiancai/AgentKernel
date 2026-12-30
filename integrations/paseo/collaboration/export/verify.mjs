import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addRegression, confirm, edit, grade, implement, review, revise, seed } from "./index.mjs";
import { baseline, digest } from "./source.mjs";

const model = "qwen3:4b-instruct-2507-q4_K_M";
const arms = ["native", "managed"];
const tasks = ["implement", "review", "revise", "confirm"];
const providers = ["codex", "claude", "codex", "claude"];
const files = ["export.mjs", "proposal.mjs", "public.test.mjs", "regression.json"];

function read(path) {
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 1_048_576);
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
}

export function readArm(out, arm) {
  const dir = join(out, arm);
  assert.ok(lstatSync(dir).isDirectory());
  const row = JSON.parse(read(join(dir, "pair.json")));
  const worktree = Object.fromEntries(files.map(name => [name, read(join(dir, name))]));
  const measurements = tasks.map((task, index) => {
    const folder = join(dir, task);
    assert.ok(lstatSync(folder).isDirectory());
    const file = providers[index] === "codex" ? "meter.jsonl" : "messages.jsonl";
    const journal = read(join(folder, file)).trimEnd().split("\n").map(line => JSON.parse(line));
    return { usage: JSON.parse(read(join(folder, "usage.json"))), journal };
  });
  const route = [join(dir, "routes.json"), join(out, "routes.json")].find(file => existsSync(file));
  const clock = join(dir, "pair.time");
  return { row, worktree, measurements, patch: read(join(dir, "change.patch")),
    control: route && JSON.parse(read(route)), timing: existsSync(clock) ? read(clock) : undefined };
}

// Replay the unified diff as data. No commands or filenames from it reach a shell.
function checkPatch(patch, worktree) {
  const lines = patch.split("\n");
  assert.equal(lines.pop(), "");
  let pos = 0;
  const changed = new Set();
  while (pos < lines.length) {
    const file = /^diff --git a\/(export\.mjs|proposal\.mjs|regression\.json) b\/\1$/.exec(lines[pos++])?.[1];
    assert.ok(file && !changed.has(file), "Unexpected or repeated patch target");
    changed.add(file);
    const original = file === "export.mjs";
    const source = original ? baseline.slice(0, -1).split("\n") : [];
    if (!original && lines[pos] === "new file mode 100644") pos++;
    if (/^index [a-f0-9]+\.\.[a-f0-9]+(?: 100644)?$/.test(lines[pos])) pos++;
    assert.equal(lines[pos++], original ? "--- a/" + file : "--- /dev/null");
    assert.equal(lines[pos++], "+++ b/" + file);
    const output = [];
    let from = 0;
    while (pos < lines.length && !lines[pos].startsWith("diff --git ")) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[pos++]);
      assert.ok(header, "Expected a unified diff hunk");
      const removed = Number(header[2] ?? 1), added = Number(header[4] ?? 1);
      const start = Number(header[1]) - Number(removed > 0);
      assert.ok(start >= from && start <= source.length);
      output.push(...source.slice(from, start));
      from = start;
      assert.equal(output.length, Number(header[3]) - Number(added > 0));
      const offset = output.length;
      while (pos < lines.length && /^[ +\-]/.test(lines[pos])) {
        const line = lines[pos++];
        if (line[0] !== "+") assert.equal(line.slice(1), source[from++]);
        if (line[0] !== "-") output.push(line.slice(1));
      }
      assert.equal(removed, from - start);
      assert.equal(added, output.length - offset);
    }
    assert.equal(output.concat(source.slice(from)).join("\n") + "\n", worktree[file]);
  }
  assert.ok(changed.has("export.mjs"));
}

function hash(value) {
  assert.match(value, /^[0-9a-f]{64}$/);
  assert.notEqual(value, digest(""));
}

function count(n, max, min = 0) {
  assert.ok(Number.isSafeInteger(n) && n >= min && n <= max);
}

function measure(turn, previous, { usage, journal }, envelope) {
  const claude = turn.provider === "claude";
  assert.equal(usage.model, model);
  assert.equal(usage.ok, true);
  assert.deepEqual(usage.violations, []);
  assert.equal(usage.completed, 1);
  assert.equal(usage.requests, 1);
  assert.equal(usage.calls.length, 1);
  const [call] = usage.calls;
  assert.equal(call.index, 0);
  assert.deepEqual(call.tools, []);
  assert.equal(call.invalidTool, undefined);
  assert.equal(call.outputHash, turn.output);
  assert.equal(call.status, 200);
  count(call.outputLimit, claude ? 2048 : 4096, 1);
  count(call.outputTokens, call.outputLimit, 1);
  count(call.inputTokens, 32768 - call.outputTokens, 1);
  count(call.elapsedMs, 1200000);
  count(call.startedMs, 1200000 - call.elapsedMs);
  assert.equal(usage.inputTokens, call.inputTokens);
  assert.equal(usage.outputTokens, call.outputTokens);
  const { elapsedMs, outputHash, outputHashes, messageHash, hasText, inputTokens, outputTokens,
    cachedTokens, status, ...request } = call;
  const phases = [{ ...request, phase: "request", violations: [] }];
  if (claude) {
    count(cachedTokens, inputTokens);
    hash(messageHash);
    hash(request.requestHash);
    if (turn.assistant !== undefined) assert.equal(messageHash, turn.assistant);
    assert.deepEqual(request.envelope, envelope);
    const inputs = previous ? [[...envelope.prefix, previous.input], [turn.input]] : [[...envelope.prefix, turn.input]];
    assert.deepEqual(request.inputHashes, inputs.at(-1));
    assert.deepEqual(request.userHashes, inputs);
    assert.deepEqual(request.previous, previous ? { input: previous.input, output: previous.output } : undefined);
    assert.ok(outputHashes.length > 0);
    outputHashes.forEach(hash);
    if (outputHashes.length === 1) assert.equal(outputHashes[0], outputHash);
    phases.push({ ...request, status, inputTokens, outputTokens, cachedTokens, phase: "usage", violations: [] });
  } else {
    assert.equal(hasText, true);
    assert.deepEqual(request.inputHashes, [turn.input]);
  }
  const { elapsedMs: ignored, ...response } = call;
  phases.push({ ...response, phase: "response", violations: [] }, { ...call, phase: "closed", violations: [] });
  assert.deepEqual(journal, phases);
  return { inputTokens, outputTokens, elapsedMs };
}

export function validatePair(trials) {
  const ids = new Set();
  function reserve(id) {
    hash(id);
    assert.ok(!ids.has(id), "Reused evidence identifier");
    ids.add(id);
  }
  const pids = new Set();
  assert.equal(trials.length, 2);
  return trials.map(({ row, measurements, worktree, patch, control, timing }, side) => {
    const { arm, turns, grade: result, records } = row;
    assert.equal(arm, arms[side]);
    assert.equal(row.phase, "complete");
    assert.equal(row.failure, undefined);
    assert.equal(row.violation, undefined);
    if (row.model !== undefined) assert.equal(row.model, model);
    reserve(row.scope);
    reserve(row.operator);
    assert.equal(turns.length, 4);
    assert.equal(records.length, side ? 4 : 0);
    assert.equal(result.passed, true);
    assert.equal(result.initial, digest(baseline));
    assert.equal(result.proposal, digest(worktree["proposal.mjs"]));
    assert.equal(result.final, digest(worktree["export.mjs"]));
    checkPatch(patch, worktree);
    const envelope = control?.envelope ?? measurements[1].usage.calls[0].envelope;
    if (control) {
      assert.equal(control.phase, "complete");
      assert.ok(control.denied.length && control.violation);
    }
    assert.ok(Array.isArray(envelope.prefix) && envelope.systemHashes.length);
    [...envelope.prefix, ...envelope.systemHashes].forEach(hash);
    const artifacts = [result.initial, result.proposal, result.reference, result.final];
    const totals = { arm, requests: 0, inputTokens: 0, outputTokens: 0, inferenceMs: 0, managedReceipts: records.length };
    for (const [i, turn] of turns.entries()) {
      assert.equal(turn.task, tasks[i]);
      assert.equal(turn.provider, providers[i]);
      for (const key of ["message", "turn", "item"]) reserve(turn[key]);
      count(turn.pid, Number.MAX_SAFE_INTEGER, 1);
      const previous = turns[i - 2];
      if (previous) {
        assert.equal(turn.session, previous.session);
        assert.equal(turn.pid, previous.pid);
      } else {
        reserve(turn.session);
        assert.ok(!pids.has(turn.pid), "Reused provider process");
        pids.add(turn.pid);
      }
      hash(turn.input);
      assert.equal(typeof turn.reply, "string");
      assert.equal(turn.output, digest(turn.reply));
      const usage = measure(turn, previous, measurements[i], envelope);
      if (turn.provider === "claude") reserve(measurements[i].usage.calls[0].messageHash);
      totals.requests++;
      totals.inputTokens += usage.inputTokens;
      totals.outputTokens += usage.outputTokens;
      totals.inferenceMs += usage.elapsedMs;
      if (side) {
        const record = records[i];
        assert.equal(record.task, turn.task);
        assert.equal(record.id, turn.message);
        assert.equal(record.output, turn.output);
        assert.equal(record.artifact, artifacts[i]);
        for (const key of ["attempt", "grant", "invocation"]) reserve(record[key]);
      }
    }
    assert.ok(totals.requests <= 24 && totals.inputTokens <= 262144 && totals.outputTokens <= 32768);
    assert.ok(totals.inferenceMs <= 1200000);
    if (row.elapsedMs !== undefined) count(row.elapsedMs, 1200000, totals.inferenceMs);
    if (timing !== undefined) {
      const time = /^seconds=(\d+(?:\.\d+)?) maxRSSKiB=(\d+) exit=0\s*$/.exec(timing);
      assert.ok(time && Number(time[1]) <= 1220 && Number(time[2]) > 0);
    }
    return totals;
  });
}

function replay({ row, worktree }) {
  const dir = mkdtempSync(join(tmpdir(), "c02-replay-"));
  try {
    const [build, inspect, repair, approve] = row.turns;
    seed(dir);
    assert.equal(build.input, digest(implement(dir)));
    edit(dir, build.reply);
    assert.equal(inspect.input, digest(review(dir)));
    addRegression(dir, inspect.reply);
    assert.equal(repair.input, digest(revise(dir)));
    edit(dir, repair.reply);
    assert.equal(approve.input, digest(confirm(dir)));
    for (const name of files) assert.equal(read(join(dir, name)), worktree[name]);
    const verdict = grade(dir, approve.reply);
    assert.deepEqual(verdict, row.grade);
    assert.equal(verdict.passed, true);
    return { proposal: verdict.proposal, reference: verdict.reference, final: verdict.final,
      planted: verdict.planted, witness: verdict.witness };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function verify(out) {
  const trials = arms.map(arm => readArm(out, arm));
  const summary = validatePair(trials);
  return { model, task: "C02", results: trials.map((trial, i) => ({ ...summary[i], ...replay(trial) })) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  console.log(JSON.stringify(verify(process.argv[2])));
}
