import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// A receiving mailbox in a different process. A rejection fences the same
// business key even if its original sender turns up after reconciliation.
const db = new DatabaseSync(process.argv[2]);
const { effect, binding, fence } = JSON.parse(readFileSync(0, "utf8"));
db.exec(`PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS decisions (
    key TEXT PRIMARY KEY, binding TEXT NOT NULL, body TEXT
  ) STRICT;
  BEGIN IMMEDIATE`);
const key = JSON.stringify([binding.scope, effect.id]);
db.prepare("INSERT OR IGNORE INTO decisions VALUES (?, ?, ?)").run(
  key, JSON.stringify(binding), fence ? null : effect.body);
db.exec("COMMIT");
const row = db.prepare("SELECT rowid AS ref, body FROM decisions WHERE key=?").get(key);
db.close();
process.stdout.write(JSON.stringify(row));
