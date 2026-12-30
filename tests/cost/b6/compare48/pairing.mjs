import assert from "node:assert/strict";

export function checkPairs(lines) {
  assert.equal(lines.length, 12, "Expected six complete pairs");
  return lines.map((line, index) => {
    const pair = 1 + Math.floor(index / 2);
    const arm = "ABBA"[index % 4];
    const match = /^(\d+) ([AB]) (\d+)$/u.exec(line);
    assert.ok(match && Number(match[1]) === pair && match[2] === arm, "Invalid pair order at " + line);
    return { pair, arm, status: Number(match[3]) };
  });
}
