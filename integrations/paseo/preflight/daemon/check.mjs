import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const expected = {
  commands: ["inspect", "resume", "pause", "pause"],
  states: ["paused", "active", "paused", "paused"],
  armed: [false, true, false, false],
  issued: 0,
  stored: { schedules: 1, count: 0, paused: true, mailbox: 0, allocators: 0, agents: 0 },
};
const advice = ["wait", "ready", "wait", "wait"];
function check(record, observed) {
  assert.deepEqual(record.facts, expected);
  assert.deepEqual(record.advice, observed ? advice : []);
  assert.match(record.identity, /^[a-f0-9]{64}$/);
  assert.ok(record.elapsedNs > 0 && record.maxRSSKiB > 0);
}
function paired(a, b) {
  check(a, false);
  check(b, true);
  assert.equal(a.identity, b.identity);
}
const [left, right] = process.argv.slice(2);
if (!left) {
  const a = { facts: expected, advice: [], identity: "a".repeat(64), elapsedNs: 1, maxRSSKiB: 1 };
  const b = { ...a, advice };
  paired(a, b);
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
  };
  for (const corrupt of Object.values(faults)) {
    const broken = structuredClone(b);
    corrupt(broken);
    assert.throws(() => paired(a, broken), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: Object.keys(faults), equivalent: true }));
} else {
  const read = file => JSON.parse(readFileSync(file, "utf8"));
  if (right) paired(read(left), read(right));
  else check(read(left), false);
  console.log(JSON.stringify({ path: "PA09", observed: Boolean(right), operation: "schedule control" }));
}
