import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { cases, judge } from "./cases.mjs";

test("G5 routing workload, reference store and attribution match the pinned inputs", () => {
  const pin = (name, expected) => assert.equal(createHash("sha256")
    .update(readFileSync(new URL(name, import.meta.url))).digest("hex"), expected, name);
  pin("cases.mjs", "16e55f2c6d1977b6fcd513ab698903cb5b7716c51bd59eecde1e89c00e61b3a4");
  pin("definition.json", "96ba9535e999db90eeff05132ff6c0c5284858261c58f84038de29190b54ab1b");
  const license = existsSync(new URL("PASEO-LICENSE.txt", import.meta.url))
    ? "PASEO-LICENSE.txt" : "../../../licenses/Paseo-Apache-2.0.txt";
  pin(license, "79d5aedce6aa0adc547336dc1bd34c5cc9308ba110fac7079ed97515ee573ad3");
  pin("../ORCA-LICENSE.txt", "ff1b611f80580d49f4b97e93a97b24eb050b0671b26b8afe16341fab699112f3");
  pin("../orca.mjs", "1c36b1dcd957f1f4394982576fab048648b834fa1dd2b2bca02a735ba860af8c");
});

test("F18 the observer rejects wildcard leakage, early, missing or repeated dispatch and stale loop counts", () => {
  const rows = cases.map(([state, ending, counts, transition]) => ({
    state, ending, counts, transition,
    statuses: ["applied", "duplicate", "conflict", "applied", "duplicate"],
    dispatches: [0, 0, 0, 1, 0],
  }));
  judge(rows);
  for (const change of [
    r => r.pop(),
    r => { r[0].dispatches[0]++; },
    r => { r[1].dispatches[3]--; },
    r => { r[2].dispatches[4]++; },
    r => { r[3].statuses[2] = "applied"; },
    r => { r[4].transition = r[1].transition; },
    r => { r[5].transition = r[4].transition; },
    r => { r[8].counts.repair--; },
    r => { r[9].transition = r[8].transition; },
    r => { r[11].transition = r[1].transition; },
  ]) {
    const corrupt = structuredClone(rows);
    change(corrupt);
    assert.throws(() => judge(corrupt), assert.AssertionError);
  }
});
