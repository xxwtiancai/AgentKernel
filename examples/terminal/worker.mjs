import assert from "node:assert/strict";
import { createInterface } from "node:readline";

assert.ok(process.stdin.isTTY && process.stdout.isTTY);
const lines = createInterface({ input: process.stdin, terminal: false });
let binding, prices, cents = 0, items = 0;
const send = (kind, value) => process.stdout.write(JSON.stringify({ binding, kind, value }) + "\n");
for await (const line of lines) {
  const frame = JSON.parse(line);
  if (!binding) {
    binding = frame.binding;
    prices = frame.input.prices;
    send("progress", { ready: true });
    continue;
  }
  assert.deepEqual(frame.binding, binding);
  const { sequence, id, choice } = frame.input;
  assert.equal(sequence, items + 1);
  if (choice === "checkout") {
    send("result", { items, cents });
    break;
  }
  assert.ok(Object.hasOwn(prices, choice));
  cents += prices[choice];
  items++;
  send("progress", { received: sequence, id, cents });
}
lines.close();
process.stdin.pause();
