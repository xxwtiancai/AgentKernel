import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkPairs } from "../compare48/pairing.mjs";
import { checkMailbox } from "./observe-pair.mjs";

const out = process.argv[2];
const read = file => readFileSync(join(out, file), "utf8").trimEnd();
const save = (file, value) => writeFileSync(join(out, file), JSON.stringify(value) + "\n");
const runs = checkPairs(read("order.txt").split("\n"));
for (const run of runs) {
  const directory = run.pair + "-" + run.arm;
  const object = file => JSON.parse(read(join(directory, file)));
  try {
    run.cost = object("whole.time");
    assert.equal(run.status, 0, "Observer failed, see " + directory + "/stderr.txt");
    assert.equal(run.cost.exit, run.status);
    assert.ok(run.cost.seconds > 0 && run.cost.seconds <= 240);
    assert.ok(run.cost.user >= 0 && run.cost.system >= 0);
    assert.ok(run.cost.maxRSSKiB > 0 && run.cost.maxRSSKiB <= Number(process.env.RSS_LIMIT_KIB));
    run.trials = checkMailbox(object("report.json"), name => {
      const stat = statSync(join(out, directory, name));
      assert.ok(stat.isDirectory() && (stat.mode & 0o777) === 0o700);
      return object(join(name, "observations.json"));
    });
  } catch (error) {
    run.failure = error.message || "Missing observation";
  }
}
save("measures.json", runs);
const failures = runs.filter(row => row.failure).map(({ pair, arm, status, failure }) => ({ pair, arm, status, failure }));
function range(samples) {
  assert.equal(samples.length, 6);
  const values = samples.toSorted((a, b) => a - b);
  return { min: values[0], median: (values[2] + values[3]) / 2, max: values[5] };
}

function metrics(run) {
  const total = lost => run.trials.filter(row => row.interruptions === lost)
    .reduce((sum, row) => sum + row.elapsedMs, 0);
  return { processSeconds: run.cost.seconds, userSeconds: run.cost.user, systemSeconds: run.cost.system,
    maxRSSKiB: run.cost.maxRSSKiB, fiveNormalMs: total(0), threeInterruptedMs: total(1) };
}

function aggregate() {
  const A = runs.filter(r => r.arm === "A").map(metrics);
  const B = runs.filter(r => r.arm === "B").map(metrics);
  return Object.fromEntries(Object.keys(A[0]).map(name => {
    const a = A.map(row => row[name]);
    const b = B.map(row => row[name]);
    const difference = b.map((value, index) => value - a[index]);
    return [name, { A1: range(a), B: range(b), BMinusA1: range(difference), difference }];
  }));
}

const costs = read("cost.tsv").split("\n").slice(1).map(line => line.split("\t"));
function count(arm, group, files) {
  const rows = costs.filter(row => row[0] === arm && row[1] === group);
  assert.equal(rows.length, files);
  const total = rows.reduce((n, row) => n + Number(row[4]), 0);
  assert.ok(Number.isSafeInteger(total) && total > 0);
  return total;
}
const A1 = count("A", "host", 1);
const bindingAndConfig = count("B", "host", 2);
const dedicatedSDK = count("B", "dedicated", 3);
const B = bindingAndConfig + dedicatedSDK;
const verdict = {
  project: "P59", scope: "B6 P59.C P59.R private file delivery", A0: null,
  candidate: read("candidate-version.txt"), commonScopePassed: failures.length === 0,
  completePairs: 6 - new Set(failures.map(r => r.pair)).size, failures,
  observedLines: { A1, bindingAndConfig, dedicatedSDK, B },
  controlMinusCandidate: failures.length ? null : A1 - B,
  performanceClaim: null, upstreamCompatibility: null, paidCalls: 0,
  ...(failures.length ? {} : { observations: aggregate() }),
};
save("verdict.json", verdict);
console.log(JSON.stringify(verdict));
if (failures.length) process.exitCode = 1;
