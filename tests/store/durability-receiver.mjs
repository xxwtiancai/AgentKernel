import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const db = new DatabaseSync(process.argv[2]);
const request = JSON.parse(readFileSync(0, "utf8"));
db.exec(`PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS writes (effect TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, validUntil INTEGER NOT NULL) STRICT;`);
const { effect, expiry, now, query } = request;
if (effect) {
  db.exec("BEGIN IMMEDIATE");
  db.prepare("INSERT INTO writes VALUES (?)").run(JSON.stringify(effect));
  db.prepare("INSERT INTO receipts VALUES (?, ?)").run(effect.id, expiry);
  db.exec("COMMIT");
}
if (now !== undefined) db.prepare("DELETE FROM receipts WHERE validUntil<=?").run(now);
const audit = db.prepare("SELECT effect FROM writes ORDER BY rowid").all().map(row => JSON.parse(row.effect));
const receipt = query && db.prepare("SELECT id FROM receipts WHERE id=?").get(query);
db.close();
process.stdout.write(JSON.stringify({ audit, receipt: receipt?.id ?? null }));
