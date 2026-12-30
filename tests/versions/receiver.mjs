import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const { id, generation, intent, body } = JSON.parse(readFileSync(0, "utf8"));
const { kind, target } = intent;
const append = (name, data) => appendFileSync(name, data + "\n", { flush: true });
append("calls.jsonl", JSON.stringify({ id, kind, target, generation, pid: process.pid, body }));
let value;
if (kind === "start") {
  const [quantity, price] = body.split(" × ").map(Number);
  assert.ok([quantity, price].every(Number.isSafeInteger));
  writeFileSync("order.json", JSON.stringify({ quantity, price }), { flag: "wx", flush: true });
  value = "Which currency?";
} else if (kind === "resume") {
  const { quantity, price } = JSON.parse(readFileSync("order.json", "utf8"));
  value = body + " " + quantity * price;
  append("invoice.txt", value);
} else {
  assert.equal(kind, "deliver");
  append("mailbox.jsonl", JSON.stringify({ id, target, body }));
  if (intent.message === "币种") value = readFileSync("currency.txt", "utf8");
}
process.stdout.write(JSON.stringify({ id, value }));
