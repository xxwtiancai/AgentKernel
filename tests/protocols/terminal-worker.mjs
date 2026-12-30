import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

assert.equal(process.stdin.isTTY && process.stdout.isTTY, true);
assert.equal(process.env.HOME, undefined);
const lines = createInterface({ input: process.stdin, terminal: false });
let binding, total = 0, mode;
const log = row => appendFileSync("seen.jsonl", JSON.stringify(row) + "\n", { flush: true });
const reply = (kind, value) => process.stdout.write(JSON.stringify({ binding, kind, value }) + "\n");
for await (const line of lines) {
  const frame = JSON.parse(line);
  if (!binding) {
    binding = frame.binding;
    mode = frame.input.mode;
    log({ binding, pid: process.pid, tty: true });
    reply("progress", { ready: true });
    continue;
  }
  assert.deepEqual(frame.binding, binding);
  const { id, sequence, choice } = frame.input;
  log({ id, sequence, choice });
  if (mode === "wrong-receipt") {
    reply("progress", { received: sequence, id: "wrong" });
    break;
  }
  if (mode === "echo") {
    process.stdout.write(line + "\n");
    break;
  }
  if (choice === "checkout") {
    reply("result", { cents: total });
    break;
  }
  assert.ok(["coffee", "tea"].includes(choice));
  total += choice === "coffee" ? 290 : 150;
  reply("progress", { received: sequence, id, subtotal: total });
}
lines.close();
process.stdin.pause();
