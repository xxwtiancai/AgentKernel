import assert from "node:assert/strict";
import { evaluate, pressureCase } from "./cases.mjs";
import { compare, pressure } from "./dispatch.mjs";

import { installed, installedPressure } from "./installed.mjs";

const route = process.argv[2];
assert.ok(route === "A" || route === "B" || route === "C");
const start = performance.now();
const cases = evaluate(route === "C" ? installed : input => compare(route, input));
const limits = route === "C" ? installedPressure(pressureCase.input) : pressure(route, pressureCase.input);
const elapsedMs = performance.now() - start;
assert.deepEqual(limits, pressureCase.expected);
console.log(JSON.stringify({
  route, node: process.version, elapsedMs, resources: process.resourceUsage(), cases, limits,
}));
