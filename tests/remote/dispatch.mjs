import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { selectEnvironment, trackRemote } from "agentkernel-scheduler/v2";
import { digest, host, operation, read, save, sign, target, trials } from "./transfer.mjs";

const [, , run, sdk, transfer, state] = process.argv;
const input = read(new URL("./orders.tsv", import.meta.url));
const origin = host();
const dbPath = join(state, "controller.sqlite");
const db = new DatabaseSync(dbPath);
const jobs = trials.map(name => operation(run, name, digest(input)));
try {
  db.exec("PRAGMA synchronous=FULL; CREATE TABLE intent(id TEXT PRIMARY KEY, state TEXT NOT NULL) STRICT");
  const store = db.prepare("INSERT INTO intent VALUES(?,?)");
  for (const op of jobs) {
    const cold = selectEnvironment(op, { ...op, revision: 1, nowMs: Date.now(), complete: false,
      candidates: [], permitted: [target(run)], explicit: target(run) });
    assert.deepEqual(cold, { kind: "wait", reason: "incomplete" });
    store.run(op.requestId, JSON.stringify(trackRemote(op)));
  }
} finally {
  db.close();
}
const controller = digest(readFileSync(dbPath));
const fingerprint = sign(join(transfer, "requests.json"), { run, sdk, origin, controller, jobs, input });
save(join(transfer, "issuer.sha256"), fingerprint + "\n");
