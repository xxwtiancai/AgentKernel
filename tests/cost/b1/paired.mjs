import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { verify, verifyProcesses } from "./contract.mjs";
import { normalize } from "./effects.mjs";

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
  const localMs = performance.now() - start;
  await verifyProcesses(url, path);
  const elapsedMs = performance.now() - start;
  const observed = readdirSync(path).filter(file => file.endsWith(".jsonl")).sort().map(file => {
    const records = readFileSync(join(path, file), "utf8").trim().split("\n").map(line => JSON.parse(line));
    return { file, effects: normalize(records) };
  });
  assert.ok(observed.length > 0);
  console.log(JSON.stringify({ phase, arm, localMs, elapsedMs, maxRSSKiB: process.resourceUsage().maxRSS, observed }));
}
