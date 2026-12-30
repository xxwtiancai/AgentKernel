import assert from "node:assert/strict";
import { constants as fs, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [, , recipient, sender] = process.argv;
const inbox = join("inbox", recipient, sender);
for (const name of readdirSync(inbox).sort()) {
  const message = JSON.parse(readFileSync(join(inbox, name), "utf8"));
  assert.equal(name, message.id + ".json");
  assert.equal(message.to, recipient);
  assert.equal(message.from, sender);
  writeFileSync("reads.jsonl", JSON.stringify(message) + "\n", { flag: fs.O_WRONLY | fs.O_SYNC | fs.O_APPEND });
  const amount = /^(\d+) x (\d+)$/u.exec(message.body);
  if (!amount || message.replyTo) continue;
  const reply = { version: 1, id: "reply-" + message.id, from: recipient, to: sender,
    body: String(Number(amount[1]) * Number(amount[2])), replyTo: message.id };
  writeFileSync(join("queue", recipient, sender, "reply.json"), JSON.stringify(reply) + "\n",
    { flag: fs.O_WRONLY | fs.O_SYNC | fs.O_CREAT | fs.O_EXCL });
}
