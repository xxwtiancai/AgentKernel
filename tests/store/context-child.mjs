import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { openContext } from "agentkernel-scheduler/sqlite";

const [{ file, log, binding, entry }] = await once(process, "message");
const db = new DatabaseSync(file);
db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
try {
  const context = openContext(db, binding.space, () => binding);
  const before = context.read("shared");
  const commit = once(process, "message");
  process.send(before.revision);
  await commit;
  let status = "applied";
  try {
    context.write("shared", before.revision, entry);
  } catch (error) {
    if (error.code !== "conflict") throw error;
    status = error.code;
  }
  appendFileSync(log, JSON.stringify({ status, value: entry.value }) + "\n", { flush: true });
} finally {
  db.close();
}
