import { once } from "node:events";
import { appendFileSync } from "node:fs";

const [, , trace, request, grant] = process.argv;
const identity = { pid: process.pid, request, grant };
function record(event) {
  appendFileSync(trace, JSON.stringify({ ...identity, event }) + "\n", { flush: true });
}

record("start");
for (;;) {
  const command = once(process, "message");
  process.send(identity);
  const [operation] = await command;
  if (operation === "finish") break;
  if (operation !== "probe") throw new Error("Unknown receiver command");
}
record("finish");
process.disconnect();
