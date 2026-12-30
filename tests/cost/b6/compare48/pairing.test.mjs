import assert from "node:assert/strict";
import test from "node:test";
import { checkPairs } from "./pairing.mjs";

const manifest = [
  "1 A 0", "1 B 0", "2 B 0", "2 A 0", "3 A 0", "3 B 0",
  "4 B 0", "4 A 0", "5 A 0", "5 B 0", "6 B 0", "6 A 0",
];

test("F18 preserve order and all twelve observations including failed processes", () => {
  assert.equal(checkPairs(manifest).length, 12);
  const failed = checkPairs(manifest.with(2, "2 B 124"));
  assert.deepEqual(failed[2], { pair: 2, arm: "B", status: 124 });
  for (const bad of [
    manifest.slice(1), [...manifest, "7 A 0"], manifest.with(1, "1 A 0"),
    manifest.with(3, "2 A -1"), manifest.with(3, "2 A 0 ignored"),
    [...manifest.slice(0, 2), "2 A 0", "2 B 0", ...manifest.slice(4)],
  ]) assert.throws(() => checkPairs(bad));
});
