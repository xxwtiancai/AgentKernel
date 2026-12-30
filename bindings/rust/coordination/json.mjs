import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [, , mode, ...args] = process.argv;
if (mode === "encode") {
  console.log(JSON.stringify([2, "hello"]));
  console.log(JSON.stringify([2, ...args]));
} else {
  assert.equal(mode, "decode");
  const lines = readFileSync(0, "utf8").trimEnd().split("\n");
  assert.equal(lines.length, 2);
  assert.deepEqual(JSON.parse(lines[0]), [2, "ready"]);
  const reply = JSON.parse(lines[1]);
  assert.ok(Array.isArray(reply) && reply[0] === 2);
  const fields = reply.slice(1);
  assert.ok(fields.every(value => typeof value === "string" && !value.includes("\0")));
  process.stdout.write(fields.join("\0"));
}
