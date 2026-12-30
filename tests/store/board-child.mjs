import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { appendFileSync } from "node:fs";
import { openBoard } from "agentkernel-scheduler/sqlite";

const [{ path, actor, trace }] = await once(process, "message");
const db = new DatabaseSync(path);
try {
  db.exec("PRAGMA busy_timeout=5000");
  const board = openBoard(db, actor.scope, actor.source);
  const start = once(process, "message");
  process.send(board.read("shared", actor).column);
  await start;
  const run = board.claim("shared", actor);
  if (run) appendFileSync(trace, JSON.stringify({ actor: actor.principal, run: run.id }) + "\n", { flush: true });
} finally { db.close(); }
