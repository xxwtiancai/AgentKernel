import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { grade } from "../p48/judge.mjs";
import { checkPairs } from "./pairing.mjs";

const out = process.argv[2];
const read = file => readFileSync(join(out, file), "utf8").trimEnd();
const save = (file, value) => writeFileSync(join(out, file), JSON.stringify(value) + "\n");
const limit = Number(process.env.RSS_LIMIT_KIB);
const runs = checkPairs(read("order.txt").split("\n"));
for (const run of runs) {
  const file = run.pair + "-" + run.arm;
  try {
    const cost = JSON.parse(read(file + ".time"));
    run.cost = cost;
    assert.equal(run.status, 0, "Observer process failed");
    assert.equal(cost.exit, run.status);
    assert.ok(cost.maxRSSKiB > 0 && cost.maxRSSKiB <= limit, "Invalid peak RSS or memory limit exceeded");
    assert.ok(cost.seconds > 0 && cost.seconds <= 80 && cost.user >= 0 && cost.system >= 0);
    run.phases = grade(read(file + ".jsonl").split("\n").map(row => JSON.parse(row)));
  } catch (error) {
    run.failure = error.message || "Missing or unreadable observation";
  }
}
save("measures.json", runs);
const failures = runs.filter(run => run.failure).map(({ pair, arm, status, failure }) => ({ pair, arm, status, failure }));

function range(values) {
  const sorted = values.toSorted((a, b) => a - b);
  assert.equal(sorted.length, 6);
  return { min: sorted[0], median: (sorted[2] + sorted[3]) / 2, max: sorted[5] };
}

function describe(arm) {
  const rows = runs.filter(run => run.arm === arm);
  const pass = index => range(rows.map(run =>
    run.phases[index].results.reduce((ms, scenario) => ms + scenario.elapsedMs, 0)));
  return {
    seconds: range(rows.map(run => run.cost.seconds)),
    maxRSSKiB: range(rows.map(run => run.cost.maxRSSKiB)),
    coldCaseTotalMs: pass(0),
    warmCaseTotalMs: pass(1),
  };
}

const costs = read("cost.tsv").split("\n").slice(1).map(line => line.split("\t"));
const consumerLines = costs.filter(([arm, category]) =>
  arm === "B" && (category === "binding" || category === "production-config"));
assert.equal(consumerLines.length, 2);
const additions = consumerLines.reduce((total, row) => total + Number(row[4]), 0);
assert.ok(Number.isSafeInteger(additions) && additions > 0);

const verdict = {
  project: "P48", scope: "B6 P48.S P48.E03 callback queue",
  native: "FairScheduler 1.1.0", candidate: read("candidate-version.txt"),
  completePairs: 6 - new Set(failures.map(row => row.pair)).size,
  failures, commonScopePassed: !failures.length,
  nativeAdditions: 0, candidateBindingAndConfig: additions,
  hostLineDelta: failures.length ? null : additions, percentReduction: null, performanceClaim: null,
  ...(failures.length ? {} : { A: describe("A"), B: describe("B") }),
};
save("verdict.json", verdict);
console.log(JSON.stringify(verdict));
if (failures.length) process.exitCode = 1;
