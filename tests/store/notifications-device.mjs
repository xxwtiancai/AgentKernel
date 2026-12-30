import { DatabaseSync } from "node:sqlite";

const [, , file, reference, outcome] = process.argv;
const parts = [];
for await (const chunk of process.stdin) parts.push(chunk);
const action = JSON.parse(Buffer.concat(parts).toString());
if (!["applied", "rejected"].includes(outcome)) throw new Error("Unknown outcome");
const db = new DatabaseSync(file);
db.exec("PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS displays (id TEXT PRIMARY KEY, row TEXT NOT NULL, action TEXT UNIQUE)");
const result = db.prepare("INSERT OR IGNORE INTO displays VALUES (?, ?, ?)")
  .run(reference, JSON.stringify({ action, outcome }), JSON.stringify(action));
db.close();
if (result.changes) process.kill(process.pid, "SIGKILL");
else process.exitCode = 2;
