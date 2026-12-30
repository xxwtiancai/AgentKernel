import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const expected = {
  commands: ["inspect", "resume", "pause", "pause"],
  states: ["paused", "active", "paused", "paused"],
  armed: [false, true, false, false],
  issued: 0,
  stored: { schedules: 1, count: 0, paused: true, mailbox: 0, allocators: 0, agents: 0 },
};
const control = {
  commands: ["runonce"], states: ["paused"], armed: [false], issued: 1,
  stored: { ...expected.stored, count: 1, allocators: 1 },
};
const hits = ["queueId", "enqueue", "withdraw", "runId", "write:paused:1",
  "runner", "createAgent", "runAgent", "write:paused:1"];
const writes = ["write:active:0", "write:paused:0"];
const advice = ["wait", "ready", "wait", "wait"];

function check(record, mode) {
  assert.deepEqual(record.facts, mode === "control" ? control : expected);
  assert.deepEqual(record.advice, mode === "shadow" ? advice : []);
  assert.deepEqual(record.hits, mode === "stock" ? null : mode === "control" ? hits : writes);
  assert.match(record.identity, /^[a-f0-9]{64}$/);
  assert.ok(record.elapsedNs > 0 && record.maxRSSKiB > 0);
}

function compare(stock, positive, native, shadow) {
  check(stock, "stock");
  check(positive, "control");
  check(native, "native");
  check(shadow, "shadow");
  assert.equal(stock.identity, native.identity);
  assert.equal(native.identity, shadow.identity);
}

const paths = process.argv.slice(2);
if (!paths.length) {
  const stock = { facts: expected, advice: [], hits: null, identity: "a".repeat(64), elapsedNs: 1, maxRSSKiB: 1 };
  const positive = { ...stock, facts: control, hits };
  const native = { ...stock, hits: writes };
  const valid = { ...native, advice };
  compare(stock, positive, native, valid);
  const faults = {
    lost: record => record.facts.commands.pop(),
    extraQuery: record => record.facts.commands.push("inspect"),
    extraId: record => record.facts.stored.allocators++,
    queued: record => record.facts.stored.mailbox++,
    agent: record => record.facts.stored.agents++,
    dormant: record => { record.facts.armed[1] = false; },
    revived: record => { record.facts.stored.paused = false; },
    changed: record => { record.identity = "b".repeat(64); },
    allHeld: record => record.advice.fill("wait"),
    fired: record => record.facts.issued++,
    missedWrite: record => record.hits.pop(),
    extraWrite: record => record.hits.push(writes[0]),
  };
  for (const corrupt of Object.values(faults)) {
    const broken = structuredClone(valid);
    corrupt(broken);
    assert.throws(() => compare(stock, positive, native, broken), assert.AssertionError);
  }
  for (const [i, hit] of hits.entries()) {
    const extra = { ...valid, hits: [...writes, hit] };
    const missing = { ...positive, hits: hits.filter((_, j) => i !== j) };
    assert.throws(() => compare(stock, positive, native, extra), assert.AssertionError);
    assert.throws(() => compare(stock, missing, native, valid), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: Object.keys(faults), extraAndMissing: hits, equivalent: true }));
} else {
  const records = paths.map(file => JSON.parse(readFileSync(file, "utf8")));
  const modes = ["stock", "control", "native", "shadow"];
  for (const [i, record] of records.entries()) check(record, modes[i]);
  if (records.length === 4) compare(...records);
  console.log(JSON.stringify({ path: "PA09", checked: modes.slice(0, records.length), operation: "schedule control" }));
}
