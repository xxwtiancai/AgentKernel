import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2];
const lines = path => readFileSync(path, "utf8").trimEnd().split("\n");
const results = {};
for (const arm of ["native", "candidate"]) {
  const samples = [];
  for (let i = 1; i <= 6; i++) {
    const pair = lines(join(out, arm + "-" + i + ".jsonl")).map(line => JSON.parse(line));
    assert.deepEqual(pair.map(row => row.phase), ["cold", "warm"]);
    for (const row of pair) {
      assert.equal(row.arm, arm);
      assert.ok(row.elapsedMs > row.localMs && row.localMs > 0 && row.maxRSSKiB > 0);
      assert.ok(row.observed.length);
    }
    samples.push(...pair);
  }
  const adapter = arm === "native" ? join(out, "native.mjs") : arm + "/index.mjs";
  const code = lines(adapter);
  const production = code.filter(line => line.trim() && !line.trim().startsWith("//")).length;
  const manifest = lines(join(out, arm === "native" ? "package.json" : "candidate/package.json"));
  const total = production + manifest.filter(line => line.trim()).length;
  const entry = JSON.parse(readFileSync(join(out, arm === "native" ? "package.json.log" : "candidate/package.json.log"), "utf8"))[0];
  assert.ok(total > 0 && entry.size > 0);
  const physicalBytes = statSync(adapter).size;
  const mean = phase => {
    const runs = samples.filter(row => row.phase === phase);
    return runs.reduce((sum, row) => sum + row.elapsedMs, 0) / runs.length;
  };
  results[arm] = { production, physical: code.length, physicalBytes, total, packageBytes: entry.size,
    coldMs: mean("cold"), warmMs: mean("warm"), maxRSSKiB: Math.max(...samples.map(row => row.maxRSSKiB)), samples };
}
const { native, candidate } = results;
for (let i = 0; i < native.samples.length; i++) {
  assert.deepEqual(candidate.samples[i].observed, native.samples[i].observed);
}
const { samples: first, ...baseline } = native;
const { samples: second, ...installed } = candidate;
console.log(JSON.stringify({ scope: "B1 adapter and manifest only", baseline, installed,
  delta: baseline.total - installed.total, threshold: 4 * installed.total <= 3 * baseline.total }));
