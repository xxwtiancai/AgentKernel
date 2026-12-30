import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { grade } from "./judge.mjs";

const dir = process.argv[2];
const read = file => readFileSync(join(dir, file), "utf8").trimEnd();
const runs = [];
const failures = [];
for (let n = 1; n <= 6; n++) {
  try {
    const cost = JSON.parse(read(n + ".time"));
    assert.ok(cost.exit === 0 && cost.maxRSSKiB > 0 && cost.maxRSSKiB <= Number(process.env.RSS_LIMIT_KIB));
    const observations = read(n + ".jsonl").split("\n").map(line => JSON.parse(line));
    const phases = grade(observations);
    runs.push({ n, cost, phases });
  } catch (error) {
    failures.push({ n, reason: error.message });
  }
}

function range(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return { min: sorted[0], max: sorted.at(-1), median: (sorted[mid] + sorted.at(-mid - 1)) / 2 };
}

const outcome = {
  role: "A0", project: "P48", subject: "FairScheduler", successful: runs.length, failures,
  commonScope: failures.length ? "incomplete" : "reuse A0 as A1",
  separatePerTenantWaitLimit: "not configurable at the pinned native entry",
  upstreamChanges: 0, comparison: null, reduction: null, paidCalls: 0,
  ...(runs.length && { processSeconds: range(runs.map(r => r.cost.seconds)),
    maxRSSKiB: range(runs.map(r => r.cost.maxRSSKiB)) }),
};
writeFileSync(join(dir, "measures.json"), JSON.stringify(runs) + "\n");
writeFileSync(join(dir, "verdict.json"), JSON.stringify(outcome) + "\n");
console.log(JSON.stringify(outcome));
if (failures.length) process.exitCode = 1;
