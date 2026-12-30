import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [mode] = process.argv.slice(2);
const lines = createInterface({ input: process.stdin, terminal: false });
const line = await lines[Symbol.asyncIterator]().next();
lines.close();
process.stdin.pause();
const { input, binding } = JSON.parse(line.value);
const record = event => appendFileSync("seen.jsonl",
  JSON.stringify({ event, binding, pid: process.pid }) + "\n", { flush: true });
const reply = (kind, value) => process.stdout.write(JSON.stringify({ kind, value, binding }) + "\n");
const total = readFileSync("orders.txt", "utf8").trim().split("\n").reduce((sum, amount) => sum + Number(amount), 0);

if (mode === "invoice") {
  record("issued");
  reply("result", total * input.multiplier);
} else if (mode === "late" || mode === "ignore") {
  const hold = setInterval(() => {}, 1000);
  process.on("SIGTERM", () => {
    record("stop");
    if (mode === "late") {
      clearInterval(hold);
      reply("result", total <= input.limit);
    }
  });
  record("started");
  reply("progress", "waiting");
} else {
  record("started");
  if (mode === "lost") process.exitCode = 0;
  else if (mode === "nonzero") process.exitCode = 3;
  else if (total <= input.limit) reply("result", true);
  else {
    reply("failed", "order limit exceeded");
    process.exitCode = 1;
  }
}
