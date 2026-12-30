import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hash, operation, races, scenarios } from "./work.mjs";

const expected = "paid\t5\t7450\nrefund\t3\t425\n";

export function judge(receipts, effects, output) {
  assert.deepEqual(receipts.map(row => row.name), scenarios);
  assert.equal(new Set(receipts.map(row => row.task)).size, scenarios.length);
  assert.equal(new Set(receipts.map(row => row.key)).size, scenarios.length);
  assert.equal(effects.length, 3 + scenarios.length * 5 + 1);
  assert.deepEqual(effects.slice(0, 3).map(row => row.event), ["denied", "denied", "denied"]);
  for (const event of effects) {
    assert.equal(event.uid, 42173);
    assert.ok(Number.isSafeInteger(event.pid) && event.pid > 1);
  }
  const writers = new Set();
  for (const item of receipts) {
    const { name, task, key } = item;
    assert.match(task, /^[0-9a-f]{32}$/);
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.equal(item.input, operation(name).inputDigest);
    assert.equal(item.first, name === "normal" ? "observed" : "unknown");
    assert.equal(item.reattached, 2);
    assert.equal(item.duplicate, true);
    assert.equal(item.output, hash(expected));
    assert.equal(output(name), expected);
    const rows = effects.slice(3).filter(row => row.name === name);
    const reply = name === "normal" ? ["reply"] : [];
    assert.deepEqual(rows.map(row => row.event), ["write", "committed", ...reply, "reply", "reply", "denied"]);
    const [written, committed] = rows;
    assert.equal(committed.pid, written.pid);
    assert.equal(committed.digest, item.output);
    assert.equal(written.digest, item.output);
    for (const event of rows.slice(0, -1)) assert.equal(event.task, task);
    assert.equal(rows.at(-1).generation, 2);
    assert.ok(!writers.has(written.pid));
    writers.add(written.pid);
    for (const recovered of rows.slice(-3, -1)) {
      assert.notEqual(recovered.pid, written.pid);
      assert.equal(recovered.generation, 2);
    }
  }
  return { transport: "OpenSSH on isolated loopback", writes: writers.size, lostResponses: 3, workerUid: 42173 };
}

export function judgeRaces(receipts, effects, output) {
  assert.deepEqual(receipts.map(row => row.name), races);
  assert.equal(new Set(receipts.map(row => row.task)).size, races.length);
  assert.equal(new Set(receipts.map(row => row.key)).size, races.length);
  const writers = new Set();
  let unclaimed = 0;
  for (const row of effects) {
    assert.ok(races.includes(row.name));
    assert.equal(row.uid, 42173);
    assert.ok(Number.isSafeInteger(row.pid) && row.pid > 1);
  }
  for (const { name, task, key, previous, final, observed, output: digest } of receipts) {
    const before = name.startsWith("before-");
    assert.match(task, /^[0-9a-f]{32}$/);
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.ok(Number.isSafeInteger(previous) && previous > 1 && Number.isSafeInteger(final) && final > previous);
    assert.equal(observed, before ? "unknown" : "reattach");
    assert.equal(digest, hash(expected));
    assert.equal(output(name), expected);
    const rows = effects.filter(row => row.name === name);
    assert.deepEqual(rows.map(row => row.event), before
      ? ["accepted", "observed", "write", "reply", "reply", "denied"]
      : ["started", "observed", "write", "stale", "reply", "reply", "denied"]);
    const [initial, watcher, written] = rows;
    for (const row of rows.slice(0, -1)) assert.equal(row.task, task);
    for (const row of [watcher, ...rows.slice(-3)]) assert.equal(row.generation, 2);
    assert.equal(new Set([initial, watcher, ...rows.slice(-3)].map(row => row.pid)).size, 5);
    assert.equal(written.digest, digest);
    if (before) {
      unclaimed++;
      assert.equal(written.pid, rows.at(-3).pid);
    } else {
      assert.equal(written.pid, initial.pid);
      assert.equal(rows[3].pid, initial.pid);
    }
    writers.add(written.pid);
  }
  assert.equal(writers.size, races.length);
  return { writes: writers.size, recoveredBeforeClaim: unclaimed, inspectedDuringExecution: races.length - unclaimed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  const read = file => readFileSync(join(dir, file), "utf8");
  const load = file => read(file).trimEnd().split("\n").map(line => JSON.parse(line));
  const output = name => read(name + ".tsv");
  const original = judge(load("receipts.jsonl"), load("effects.jsonl"), output);
  const interleavings = judgeRaces(load("races.jsonl"), load("race-effects.jsonl"), output);
  console.log(JSON.stringify({ ...original, interleavings }));
}
