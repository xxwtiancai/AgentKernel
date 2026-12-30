import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { verify, verifyProcesses } from "./contract.mjs";
import { normalize } from "./effects.mjs";
import { verifySupplement } from "./supplement/contract.mjs";

function notifications(records) {
  const original = records[0];
  const result = records.find(r => r.kind === "deliver").mail;
  const actions = new Set();
  return records.map(row => {
    assert.ok(row.id && !actions.has(row.id));
    actions.add(row.id);
    if (row === original) return { task: row.task, kind: row.kind, target: row.target, input: row.input };
    if (row.kind === "deliver") {
      assert.equal(row.message, result.id);
      assert.equal(result.attempt, original.attempt);
      return { kind: row.kind, route: row.route, to: row.target, from: result.from, body: result.body };
    }
    assert.notEqual(row.grant, original.grant);
    assert.deepEqual(row.messageIds, [row.messages[0].id]);
    const [notice] = JSON.parse(row.input);
    assert.equal(notice.attempt, original.attempt);
    assert.equal(notice.message, result.id);
    return { kind: row.kind, from: row.messages[0].from, to: row.target, task: notice.task, outcome: notice.outcome };
  });
}

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , arm, directory] = process.argv;
assert.ok(["native", "candidate"].includes(arm));
const url = new URL("./" + arm + "/index.mjs", import.meta.url);
const { open } = await import(url);
for (const phase of ["cold", "warm"]) {
  const path = join(directory, phase);
  mkdirSync(path, { recursive: true });
  const start = performance.now();
  await verify(open, path);
  await verifySupplement(open, path);
  const localMs = performance.now() - start;
  await verifyProcesses(url, path);
  const elapsedMs = performance.now() - start;
  const observed = readdirSync(path).filter(file => file.endsWith(".jsonl")).sort().map(file => {
    const records = readFileSync(join(path, file), "utf8").trim().split("\n").map(line => JSON.parse(line));
    return { file, effects: file.startsWith("watch-") ? notifications(records) : normalize(records) };
  });
  assert.ok(observed.length > 0);
  console.log(JSON.stringify({ phase, arm, localMs, elapsedMs, maxRSSKiB: process.resourceUsage().maxRSS, observed }));
}
