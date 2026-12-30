import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const steps = ["newest", "duplicate", "focus", "retry", "transfer", "duplicate-transfer", "restored"];
const sent = ["newest", "retry", "transfer", "restored"];
const winners = [1, null, 0, 1, 0];
const allowed = ["sent", "deduplicated", "suppressed", "sent", "sent", "deduplicated", "sent"];

function check(row, mode) {
  assert.equal(row.mode, mode);
  assert.equal(row.complete, true);
  assert.deepEqual(row.steps.map(s => s.name), steps);
  assert.deepEqual(row.steps.map(s => s.status), allowed);
  assert.equal(row.steps[2].reason, "focused");
  assert.equal(row.denied, 2);
  assert.deepEqual(row.schedules, ["active", "paused"]);
  assert.ok(row.sameOperator && row.distinctObserver);
  assert.ok(row.throttled >= 1 && row.admitted >= 5 && row.throttled + row.admitted === 12);
  assert.equal(row.devices.length, 3);
  const streams = row.devices;
  const ids = streams[0].map(entry => entry.id);
  assert.equal(ids.length, winners.length + row.admitted);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(typeof id === "string" && id.length > 0);
  for (const [i, queue] of streams.entries()) {
    assert.deepEqual(queue.map(e => e.id), ids);
    assert.deepEqual(queue.map(e => e.notify), ids.map((_, j) => (j < winners.length ? winners[j] : 0) === i));
  }
  assert.deepEqual(row.steps.filter(s => sent.includes(s.name)).map(s => s.notificationId),
    ids.slice(0, winners.length).filter((_, i) => i !== 1));
  assert.deepEqual([...row.burst].sort(), ids.slice(winners.length).sort());
  if (mode === "switch") {
    assert.deepEqual(row.switches, [1, 2, "stale", 3]);
    assert.deepEqual(row.policies, ["native", "native", "kernel", "kernel", "kernel", "native"]);
    assert.equal(row.held, ids[3]);
    assert.equal(row.pendingDuringSwitch, true);
  }
  return { steps: row.steps.map(s => s.status), winners, denied: row.denied, schedules: row.schedules };
}

if (!process.argv[2]) {
  const sample = {
    mode: "switch", complete: true, steps: steps.map((name, i) => ({ name, status: allowed[i],
      ...(i === 2 ? { reason: "focused" } : {}), ...(sent.includes(name) && { notificationId: "id" + [0, 2, 3, 4][sent.indexOf(name)] }) })),
    denied: 2, schedules: ["active", "paused"], sameOperator: true, distinctObserver: true,
    admitted: 5, throttled: 7, burst: ["id5", "id6", "id7", "id8", "id9"],
    devices: [0, 1, 2].map(i => [...winners, 0, 0, 0, 0, 0].map((winner, j) => ({ id: "id" + j, notify: i === winner }))),
    switches: [1, 2, "stale", 3], policies: ["native", "native", "kernel", "kernel", "kernel", "native"],
    held: "id3", pendingDuringSwitch: true,
  };
  check(sample, "switch");
  const corruptions = [
    row => { row.complete = false; },
    row => row.devices[0].pop(),
    row => row.devices[1].push(row.devices[1][0]),
    row => { row.devices[0][0].notify = true; },
    row => { row.devices[2][1].notify = true; },
    row => { row.steps[4].notificationId = "id0"; },
    row => { row.denied = 1; },
    row => row.schedules.reverse(),
    row => { row.pendingDuringSwitch = false; },
    row => row.policies.push("native"),
    row => { row.switches[2] = 3; },
  ];
  for (const mutate of corruptions) {
    const altered = structuredClone(sample);
    mutate(altered);
    assert.throws(() => check(altered, "switch"), assert.AssertionError);
  }
  console.log(JSON.stringify({ corruptions: corruptions.length }));
} else {
  const modes = ["original", "disabled", "shadow", "managed", "switch"];
  for (let repeat = 1; repeat <= 3; repeat++) {
    let baseline;
    for (const mode of modes) {
      const row = JSON.parse(readFileSync(join(process.argv[2], mode + "-" + repeat + ".json"), "utf8"));
      const result = check(row, mode);
      if (mode === "original") baseline = result;
      else assert.deepEqual(result, baseline);
    }
  }
  console.log(JSON.stringify({ scope: "PA07 HP12 local recipient selection", modes, repeats: 3 }));
}
