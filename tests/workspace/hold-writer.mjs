import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const db = new DatabaseSync(process.argv[2]);
db.exec("PRAGMA busy_timeout=5000; BEGIN IMMEDIATE");
const expiresAtMs = Date.now() + 1100;
process.send({ pid: process.pid, expiresAtMs });
while (Date.now() <= expiresAtMs) await delay(expiresAtMs - Date.now() + 30);
db.exec("COMMIT");
db.close();
process.disconnect();
