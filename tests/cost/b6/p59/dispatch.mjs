import { constants as fs, writeFileSync } from "node:fs";
import { scan } from "./mailbox.mjs";

const [, , from, to, dropAfter] = process.argv;
scan(".", from, to, message => {
  writeFileSync("appended.jsonl", JSON.stringify(message) + "\n", { flag: fs.O_WRONLY | fs.O_SYNC | fs.O_APPEND });
  if (dropAfter === message.id) process.kill(process.pid, "SIGKILL");
});
