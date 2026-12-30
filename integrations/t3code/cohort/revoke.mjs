import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import { transfer } from "./owner.mjs";

const [, , root, host, filename] = process.argv;
const writer = Number(host);
assert.equal(process.platform, "linux");
assert.equal(process.env.CI, "true");
assert.equal(writer, process.ppid);
assert.ok(writer > 1 && process.pid !== writer);
assert.equal(root, process.env.HOME + "/cohort.db");
assert.equal(filename, process.env.HOME + "/writer.json");
const state = () => readFileSync("/proc/" + writer + "/status", "utf8").match(/^State:\s+(\S)/m)?.[1];
try {
  const proof = JSON.parse(readFileSync(filename, "utf8"));
  const until = performance.now() + 5000;
  while (state() !== "T" && performance.now() < until) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(state(), "T");
  const db = new DatabaseSync(root);
  db.exec("PRAGMA busy_timeout=2000");
  const current = transfer(db, proof, "native");
  db.close();
  assert.equal(state(), "T");
  writeFileSync(filename + ".receipt", JSON.stringify({ writer, controller: process.pid, state: "T", current }),
    { flag: "wx", flush: true, mode: 0o600 });
} finally {
  if (process.ppid === writer) process.kill(writer, "SIGCONT");
}
