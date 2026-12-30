import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [mode, arg] = process.argv.slice(2);
const lines = createInterface({ input: process.stdin, terminal: false });
const { value } = await lines[Symbol.asyncIterator]().next();
lines.close();
process.stdin.pause();
const request = JSON.parse(value);
const { input, binding } = request;
const send = (kind, value, who = binding) => process.stdout.write(JSON.stringify({ kind, value, binding: who }) + "\n");
const journal = event => appendFileSync("events.jsonl", JSON.stringify({
  event, binding, pid: process.pid,
}) + "\n", { flush: true });
journal("start");
if (mode === "hold" || mode === "ignore") {
  process.on("SIGTERM", () => {
    journal("signal");
    if (mode === "hold") process.exit(0);
  });
  setInterval(() => {}, 1000);
  send("progress", "started");
} else if (mode === "echo") {
  process.stdout.write(value + "\n");
} else if (mode === "lost") {
  process.exitCode = 0;
} else if (mode === "large") {
  process.stderr.write("x".repeat(8192));
  send("result", true);
} else if (mode === "foreign") {
  send("result", 5, { ...binding, taskId: "another" });
} else if (mode === "repeat") {
  send("result", 5);
  send("result", 6);
} else if (mode === "failed") {
  send("failed", "input invalid");
  process.exitCode = 1;
} else if (mode === "late") {
  send("result", 5);
  process.exitCode = 3;
} else {
  const product = input.values.reduce((acc, number) => acc * number, 1);
  send("progress", { count: input.values.length });
  send("result", { product, arg, tty: !!process.stdin.isTTY && !!process.stdout.isTTY,
    cwd: process.cwd(), locale: process.env.LANG, inherited: !!(process.env.HOME || process.env.CI),
    input: input.label });
}
