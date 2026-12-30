import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { openHandover } from "agentkernel-scheduler/sqlite";

const [, , path, mode, facts, raw] = process.argv;
const authority = JSON.parse(facts);
const ticket = JSON.parse(raw);
const db = new DatabaseSync(path);
db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
const session = openHandover(db, authority.origin, () => authority);
const gate = once(process, "message");
process.send("ready");
await gate;
try {
  if (mode === "cancel") {
    process.send(session.withdraw(ticket).kind);
  } else {
    const result = session.activate(ticket, writer => {
      db.prepare("INSERT INTO native VALUES (?,?)").run("switch", writer.session);
      return true;
    });
    if (mode === "drop") process.kill(process.pid, "SIGKILL");
    process.send(result.kind);
  }
} catch (error) {
  if (error.code !== "conflict") throw error;
  process.send("conflict");
}
db.close();
