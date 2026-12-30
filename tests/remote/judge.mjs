import assert from "node:assert/strict";
import { trials } from "./transfer.mjs";

export function check({ hosts, rows, effects }) {
  assert.equal(hosts.length, 3);
  assert.equal(new Set(hosts).size, 3);
  hosts.forEach(value => assert.match(value, /^[0-9a-f]{64}$/));
  assert.deepEqual(rows.map(row => row.name), trials);
  assert.equal(new Set(rows.map(row => row.key)).size, trials.length);
  assert.equal(effects.length, trials.length);
  for (const [i, record] of rows.entries()) {
    const { name, key, task, pid, output } = record;
    const fault = name !== "normal";
    assert.equal(record.signal, fault ? "SIGKILL" : null);
    assert.equal(record.exit, fault ? null : 0);
    assert.equal(record.direct, !fault);
    assert.equal(record.generation, fault ? 2 : 1);
    assert.equal(record.committed, true);
    assert.equal(record.duplicate, true);
    assert.equal(record.oldRejected, fault);
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.match(output, /^[0-9a-f]{64}$/);
    assert.ok(Number.isSafeInteger(pid) && pid > 0);
    assert.ok(typeof task === "string" && task.trim());
    assert.ok(Number.isSafeInteger(effects[i].pid) && effects[i].pid > 0 && effects[i].pid !== pid);
    assert.deepEqual(effects[i], { name, key, task, output, pid: effects[i].pid });
  }
}
