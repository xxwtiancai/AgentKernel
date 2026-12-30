import { DatabaseSync } from "node:sqlite";

const [, , file, reference] = process.argv;
const parts = [];
for await (const chunk of process.stdin) parts.push(chunk);
const action = JSON.parse(Buffer.concat(parts).toString());
const db = new DatabaseSync(file);
db.exec("PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS displays (id TEXT PRIMARY KEY, row TEXT UNIQUE)");
db.prepare("INSERT INTO displays VALUES (?, ?)").run(reference, JSON.stringify({ action, outcome: "applied" }));
db.close();
process.kill(process.pid, "SIGKILL");
