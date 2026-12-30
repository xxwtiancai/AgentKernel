import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { digest, open, sign, trials } from "./transfer.mjs";
import { check } from "./judge.mjs";

test("M12 a different signer, modified operation or substituted reply cannot cross the transfer", t => {
  const dir = mkdtempSync(join(tmpdir(), "ak-handoff-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const left = join(dir, "sender");
  const right = join(dir, "receiver");
  const one = sign(left, { role: "controller", attempt: 1 });
  const other = sign(right, { role: "controller", attempt: 1 });
  assert.deepEqual(open(left, one), { role: "controller", attempt: 1 });
  assert.throws(() => open(left, other));
  const envelope = JSON.parse(readFileSync(left, "utf8"));
  envelope.payload.attempt++;
  writeFileSync(left, JSON.stringify(envelope));
  assert.throws(() => open(left, one));
});

test("M12 the independent observer rejects lost, repeated, misbound and unobserved work", () => {
  const rows = trials.map((name, i) => ({
    name, task: "task-" + name, key: digest(name), output: digest("result"),
    pid: i + 100, signal: i ? "SIGKILL" : null, exit: i ? null : 0, direct: !i,
    generation: i ? 2 : 1, committed: true, duplicate: true, oldRejected: Boolean(i),
  }));
  const effects = rows.map(({ name, key, task, output }, i) => ({ name, key, task, output, pid: 200 + i }));
  const valid = { hosts: ["origin", "receiver", "recover"].map(digest), rows, effects };
  check(valid);
  for (const change of [
    o => o.rows.pop(), o => o.effects.pop(), o => o.effects.push(o.effects[1]),
    o => { o.effects[2].task = o.rows[3].task; },
    o => { o.rows[2].key = o.rows[1].key; },
    o => { o.rows[1].generation = 1; },
    o => { o.rows[2].direct = true; },
    o => { o.rows[1].oldRejected = false; },
    o => { o.rows[0].direct = false; },
    o => { o.rows[3].signal = null; },
    o => { o.rows[3].committed = false; },
    o => { o.rows[2].duplicate = false; },
    o => { o.effects[0].output = digest("bad"); },
    o => { o.effects[0].pid = o.rows[0].pid; },
    o => { o.hosts[1] = o.hosts[0]; },
  ]) {
    const bad = structuredClone(valid);
    change(bad);
    assert.throws(() => check(bad), assert.AssertionError);
  }
});
