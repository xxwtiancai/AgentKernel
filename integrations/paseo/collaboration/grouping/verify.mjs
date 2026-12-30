import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { taskFromSource } from "./index.mjs";

const [oldPath, currentPath, promptPath, licensePath] = process.argv.slice(2);
const read = file => readFileSync(file, "utf8");
const hash = text => createHash("sha256").update(text).digest("hex");
const original = read(oldPath);
const corrected = read(currentPath);
const commands = read(promptPath);
const license = read(licensePath);
assert.equal(hash(license), "79d5aedce6aa0adc547336dc1bd34c5cc9308ba110fac7079ed97515ee573ad3");
assert.equal(hash(corrected), "aaa02e9e993d4792faa6e8d54b298e53e0a28793250ca0c0d54f530ef3d2e98d");
assert.equal(hash(commands), "8c0bcddc8dcd908ee3587d40096a5761502dc0b0034290223bc243a6045c2c57");

const task = taskFromSource(original);
const baseline = original.split("\n")[394].trim();
const fixed = corrected.split("\n")[504].trim();
const pair = JSON.stringify({ sender: "agent", messages: ["/compact", "Any changes?"], groups: 2 });
assert.throws(() => taskFromSource(corrected), /digest/);
assert.throws(() => taskFromSource(original.replace(baseline, fixed)), /digest/);
assert.ok(task.implement.includes(baseline));
assert.ok(!task.implement.includes(fixed));
assert.ok(task.review(fixed).split("\n").includes(fixed));
assert.throws(() => task.review(fixed + "\nextra()"));
const before = task.grade(baseline, pair);
const after = task.grade(fixed, pair);
assert.deepEqual(before, { passed: false, checks: 36, correct: 34, patchPassed: false, reviewPassed: false,
  originalGroups: 1, proposedGroups: 1 });
assert.deepEqual(after, { passed: true, checks: 36, correct: 36, patchPassed: true, reviewPassed: true,
  originalGroups: 1, proposedGroups: 2 });
assert.equal(task.grade(fixed, pair.replace("agent", "human")).passed, false);
console.log(JSON.stringify({ scope: "historical grouping controls", before, after,
  legacy: hash(original), corrected: hash(corrected), commandSource: hash(commands), license: hash(license),
  implementationPrompt: hash(task.implement), reviewerPromptWithReference: hash(task.review(fixed)) }));
