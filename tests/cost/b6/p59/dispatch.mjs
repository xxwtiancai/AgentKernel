import { appendFileSync } from "node:fs";
import { scan } from "./mailbox.mjs";

const [, , from, to, dropAfter] = process.argv;
scan(".", from, to, message => {
  appendFileSync("appended.jsonl", JSON.stringify(message) + "\n", { flush: true });
  if (dropAfter === message.id) process.kill(process.pid, "SIGKILL");
});
