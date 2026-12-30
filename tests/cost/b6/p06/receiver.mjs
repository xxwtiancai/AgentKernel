import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

const [, , file, command, packet] = process.argv;
const db = new DatabaseSync(file);
db.exec(`PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS notices (
    serial INTEGER PRIMARY KEY, wire TEXT UNIQUE NOT NULL, session TEXT NOT NULL,
    pool TEXT NOT NULL, item TEXT NOT NULL, amount INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS observations (serial INTEGER PRIMARY KEY, event TEXT NOT NULL) STRICT`);
const select = "SELECT item, amount, wire, session, pool FROM notices";
if (command === "read") {
  const attempts = db.prepare("SELECT event FROM observations ORDER BY serial").all().map(r => JSON.parse(r.event));
  const effects = db.prepare(select + " ORDER BY serial").all();
  const total = db.prepare("SELECT SUM(amount) AS total FROM notices").get().total;
  console.log(JSON.stringify({ attempts, effects, total }));
} else {
  const { note, session, pool, pid: sender, pending } = JSON.parse(packet);
  assert.equal(note.delivery, "steer");
  assert.equal(note.resume, true);
  assert.equal(note.metadata.poolId, pool);
  assert.equal(note.metadata.kind, "message");
  const parsed = /(?:^|\s)Book ([A-Z]) for (\d+) cents$/u.exec(note.text);
  assert.ok(parsed);
  const { id: wire } = note;
  const item = parsed[1], amount = Number(parsed[2]);
  const receipt = { item, amount, wire, session, pool };
  db.exec("BEGIN IMMEDIATE");
  let outcome = "rejected";
  if (command === "receive") {
    const row = db.prepare(select + " WHERE wire=?").get(wire);
    if (row) {
      assert.deepEqual({ ...row }, receipt);
      outcome = "duplicate";
    } else {
      db.prepare("INSERT INTO notices(item,amount,wire,session,pool) VALUES (?,?,?,?,?)")
        .run(item, amount, wire, session, pool);
      outcome = "applied";
    }
  }
  db.prepare("INSERT INTO observations(event) VALUES (?)")
    .run(JSON.stringify({ ...receipt, outcome, sender, pending, receiver: process.pid }));
  db.exec("COMMIT");
  console.log(JSON.stringify({ wire, outcome }));
}
db.close();
