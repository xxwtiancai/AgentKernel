import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
assert.ok(["native", "candidate"].includes(mode), "Expected native or candidate");
const timeoutMs = 5000;
const cases = [
  { input: ' { "title": "  Export 空列 " } ', reviewed: '{"title":"  Export 空列 "}', value: "Export 空列" },
  { input: '{ "title": "Quote" }', reviewed: '{"title":"Quote"}', value: "Quote" },
  { input: "{", error: "SyntaxError" },
  { input: "{}", reviewed: "{}", error: "TypeError" },
];

function judge({ rows, maxRSSKiB, lateCalls }) {
  assert.ok(Number.isFinite(maxRSSKiB) && maxRSSKiB > 0);
  assert.deepEqual(lateCalls, []);
  assert.equal(rows.length, cases.length);
  for (const [i, { input, reviewed, value, error }] of cases.entries()) {
    assert.ok(Number.isSafeInteger(rows[i].elapsedNs) && rows[i].elapsedNs >= 0);
    const calls = [["implement", input]];
    if (reviewed !== undefined) calls.push(["review", reviewed]);
    assert.deepEqual(rows[i].calls, calls);
    assert.deepEqual(rows[i].result, error ? { error, propagated: true } : { value });
  }
}

function observe(side) {
  const child = spawnSync(process.execPath, [
    fileURLToPath(new URL("./observe.mjs", import.meta.url)), side, JSON.stringify(cases.map(c => c.input)),
  ], { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL" });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

function source(name) {
  const code = readFileSync(new URL(`./${name}.mjs`, import.meta.url), "utf8");
  const lines = code.split("\n").map(line => line.trim())
    .filter(line => line && !/^(\/\/|\/\*|\*)/.test(line));
  return { lines: lines.length, sha256: createHash("sha256").update(code).digest("hex") };
}

const controls = ["missing", "extra", "wrong-input", "swapped", "denied", "unknown", "lost-error"];
for (const mutation of controls) {
  const sample = observe(mutation);
  assert.throws(() => judge(sample), assert.AssertionError, `F18 missed ${mutation}`);
}
const baseline = observe("native");
judge(baseline);
judge(observe("equivalent"));
const report = {
  scope: "G1 B0 serial and B1 short example only",
  node: process.version, cores: cpus().length, load: loadavg(), timeoutMs,
  clock: "hrtime.bigint, call to settled result, excluding module import and process startup",
  memory: "fresh process high-water RSS in KiB, includes import and observer",
  budget: { modelCalls: 0, services: 0 }, controls, baseline,
  sources: {
    native: source("native"), business: source("business"),
    observer: source("observe"), scorer: source("check"),
  },
  pairs: [], failures: [],
};
if (mode === "candidate") {
  report.sources.candidate = source("candidate");
  report.extraLines = report.sources.candidate.lines - report.sources.native.lines;
  if (report.sources.candidate.lines > 10) report.failures.push("B1 short example exceeds 10 lines");
  for (let i = 0; i < 6; i++) {
    const pair = [];
    for (const side of i % 2 ? ["candidate", "native"] : ["native", "candidate"]) {
      const entry = { side };
      pair.push(entry);
      try {
        entry.sample = observe(side);
        judge(entry.sample);
      } catch (error) {
        entry.failure = error.message;
        report.failures.push({ pair: i, side, failure: error.message });
      }
    }
    report.pairs.push(pair);
  }
}
console.log(JSON.stringify(report));
if (report.failures.length) process.exitCode = 1;
