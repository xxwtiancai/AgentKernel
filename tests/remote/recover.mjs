import assert from "node:assert/strict";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { reconcileRemote, trackRemote } from "agentkernel-scheduler/v2";
import { authority, digest, host, open, operation, read, save, target, trials } from "./transfer.mjs";
import { check } from "./judge.mjs";

const [, , run, sdk, transfer, local, returned, out, issuer, receiverKey] = process.argv;
const began = performance.now();
const recovery = host();
assert.notEqual(issuer, receiverKey);
const file = join(transfer, "requests.json");
const source = open(file, issuer);
const delivery = open(join(returned, "receipts.json"), receiverKey);
assert.equal(source.run, run);
assert.equal(delivery.run, run);
assert.equal(source.sdk, sdk);
assert.equal(delivery.sdk, sdk);
assert.equal(source.input, read(new URL("./orders.tsv", import.meta.url)));
assert.equal(delivery.request, digest(readFileSync(file)));
assert.equal(digest(readFileSync(join(local, "controller.sqlite"))), source.controller);
assert.deepEqual(source.jobs, trials.map(name => operation(run, name, digest(source.input))));
function records(name) {
  const bytes = read(join(returned, name + ".jsonl"));
  assert.equal(digest(bytes), delivery[name]);
  return bytes.trimEnd().split("\n").map(line => JSON.parse(line));
}
const effects = records("effects");
const hosts = [source.origin, delivery.receiver, recovery];
const { rows } = delivery;
check({ hosts, rows, effects });
assert.deepEqual(records("starts"), effects.map(({ name, key, task, pid }) => ({ name, key, task, pid })));
assert.deepEqual(records("interruptions"), rows.flatMap(({ name, key, task, pid, output, exit, signal, generation, direct }) => [
  { name, event: "observed-commit", key, task, digest: output, pid },
  { name, event: "exit", pid, exit, signal },
  { name, event: direct ? "returned" : "recovered", task, generation },
]));
const expected = "account,count,net_cents\nEast,2,2350\nNorth,3,1750\nWest,3,2925\n";
const recovered = join(out, "recovered.sqlite");
copyFileSync(join(local, "controller.sqlite"), recovered);
const db = new DatabaseSync(recovered);
try {
  const lookup = db.prepare("SELECT state FROM intent WHERE id=?");
  const saveState = db.prepare("UPDATE intent SET state=? WHERE id=?");
  for (const [i, row] of rows.entries()) {
    const op = source.jobs[i];
    const load = () => JSON.parse(lookup.get(op.requestId).state);
    const original = load();
    assert.deepEqual(original, trackRemote(op));
    assert.equal(row.key, digest(original.key));
    assert.equal(original.phase, "unknown");
    assert.equal(row.output, digest(expected));
    assert.equal(read(join(returned, row.name + ".csv")), expected);
    const observation = row.observation;
    const direct = join(returned, row.name + ".direct");
    assert.equal(existsSync(direct), row.direct);
    if (row.direct) assert.deepEqual(JSON.parse(read(direct)), observation);
    assert.equal(observation.key, original.key);
    assert.equal(observation.remoteTask, row.task);
    assert.equal(observation.connectionGeneration, row.generation);
    assert.deepEqual(observation.target, target(run));
    const auth = authority(op, row.generation);
    const denied = reconcileRemote(original, observation, { ...auth, authorized: false });
    assert.equal(denied.kind, "denied");
    assert.deepEqual(denied.next, original);
    const stale = { ...observation, target: { ...target(run), instance: "previous" } };
    assert.equal(reconcileRemote(original, stale, auth).kind, "denied");
    if (!row.direct) assert.equal(reconcileRemote(original, observation, authority(op, 1)).kind, "denied");
    const decision = reconcileRemote(original, observation, auth);
    assert.equal(decision.kind, "complete");
    assert.equal(decision.next.remoteTask, row.task);
    assert.equal(saveState.run(JSON.stringify(decision.next), op.requestId).changes, 1);
    assert.equal(reconcileRemote(load(), observation, auth).kind, "duplicate");
    const late = { ...observation, sequence: observation.sequence + 1,
      dispatch: { status: "failed", workerState: "failed", taskSettledHere: 0 } };
    assert.equal(reconcileRemote(load(), late, auth).kind, "late");
    assert.equal(load().phase, "complete");
  }
} finally {
  db.close();
}
const elapsedMs = performance.now() - began;
assert.ok(elapsedMs <= 60_000);
const verdict = { run, sdk, hosts, channel: "signed asynchronous Actions artifacts", observed: effects.length,
  lost: rows.filter(row => !row.direct).length, elapsedMs, maxRSSKiB: process.resourceUsage().maxRSS,
  outputs: rows.map(({ name, task, output }) => ({ name, task, output })) };
save(join(out, "verdict.json"), JSON.stringify(verdict) + "\n");
console.log(JSON.stringify(verdict));
