import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { openTriggers } from "agentkernel-scheduler/sqlite";

const [, , mode, path, file] = process.argv;
const db = new DatabaseSync(path);
db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
const store = openTriggers(db, "team");
if (mode === "race") {
  const ready = once(process, "message");
  process.send(store.read("answer").pending);
  await ready;
}
const claimed = store.claim("answer", input => {
  db.prepare("INSERT INTO outbox VALUES (?, ?)").run(input.key, JSON.stringify(input));
  if (mode === "crash") process.kill(process.pid, "SIGKILL");
  return true;
});
db.close();
if (claimed) appendFileSync(file, JSON.stringify(claimed) + "\n", { flush: true });
