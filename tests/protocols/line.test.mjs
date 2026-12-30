import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const entry = 'import { runLines } from "agentkernel-scheduler/line"; await runLines(process);';
const hello = '[2,"hello"]\n';
const task = "9007199254740993";
const note = "合计 🌲\n🚢";
const submit = [2, "submit", "s", task, note];

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-line-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "work.sqlite");
  function session(role, input, scope = "queue") {
    const child = spawnSync(process.execPath, ["--input-type=module", "--eval", entry, "--", file, scope, role],
      { input, timeout: 5000, encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    return child.stdout.trimEnd().split("\n").map(row => JSON.parse(row));
  }
  function call(role, args, scope) {
    const rows = session(role, hello + JSON.stringify(args) + "\n", scope);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], [2, "ready"]);
    return rows[1];
  }
  return { file, session, call };
}

test("M20.5 stale or malformed frames never open a database", t => {
  const { file, session } = fixture(t);
  const valid = JSON.stringify(submit) + "\n";
  const invalid = [
    valid, '[3,"hello"]\n' + valid, '[2.0000000000000001,"hello"]\n' + valid,
    hello + '["2","submit","s","T","value"]\n', hello + '[2,"submit","s",9007199254740993,"v"]\n',
    hello + '[2,"submit","s","T",null]\n', hello + '[2,"submit","s","T",{"v":0,"v":1}]\n',
    hello + '[2,"submit","s","T","\\ud800"]\n',
    hello + '[2,"submit","s","T"]\n', hello + '[2,"unknown","s","T"]\n',
    hello + '[2,"submit","s","T","v","worker"]\n', hello + valid.trimEnd(),
    hello + '[2,"submit","s","T","' + "x".repeat(65536) + '"]\n',
    Buffer.concat([Buffer.from(hello + '[2,"submit","s","T","'), Buffer.from([255]), Buffer.from('"]\n')]),
  ];
  for (const bytes of invalid) {
    const rows = session("owner", bytes);
    assert.equal(rows.at(-1)[1], "error");
    assert.equal(existsSync(file), false);
  }
});

test("M20.3 independent owner and worker reconnect with a question and a fresh turn", t => {
  const { call } = fixture(t);
  const owner = (...args) => call("owner", [2, ...args]);
  const worker = (...args) => call("worker", [2, ...args]);
  assert.deepEqual(call("owner", submit), [2, "applied", "s", task]);
  assert.deepEqual(call("owner", submit), [2, "duplicate", "s", task]);
  assert.equal(owner("submit", "s", task, "changed")[1], "conflict");
  assert.equal(call("worker", submit)[3], "denied");
  assert.equal(call("owner", [2, "read", "read", task], "other")[1], "missing");
  const ready = worker("read", "r", task);
  assert.deepEqual(ready.slice(0, 4), [2, "ready", "r", task]);
  const [, start, , , attempt, grant, input] = worker("claim", "claim-1", task, ready[4]);
  assert.equal(start, "start");
  assert.equal(input, note);
  assert.deepEqual(worker("read", "check", task), [2, "inflight", "check", task, attempt, grant]);
  assert.equal(worker("claim", "claim-1", task, ready[4])[1], "stale");
  assert.equal(owner("ask", "q", task, attempt, grant, "Q", "rate?")[3], "denied");
  const ask = [2, "ask", "q", task, attempt, grant, "Q", "rate?"];
  assert.equal(call("worker", ask)[1], "applied");
  assert.equal(call("worker", ask)[1], "duplicate");
  assert.deepEqual(owner("read", "question", task), [2, "waiting", "question", task, "Q", "rate?"]);
  assert.equal(owner("reply", "bad", task, "another", "5")[1], "error");
  assert.equal(owner("reply", "answer", task, "Q", "5")[1], "applied");
  assert.equal(owner("reply", "answer", task, "Q", "5")[1], "duplicate");
  assert.equal(owner("reply", "answer", task, "Q", "4")[1], "conflict");
  const next = worker("read", "next", task);
  assert.equal(worker("claim", "old", task, ready[4])[1], "stale");
  const turn = worker("claim", "claim-2", task, next[4]);
  assert.deepEqual(turn.slice(0, 5), [2, "resume", "claim-2", task, attempt]);
  assert.notEqual(turn[5], grant);
  assert.deepEqual(turn.slice(6), [note, "Q", "5"]);
  assert.equal(worker("commit", "obsolete", task, attempt, grant, "wrong")[1], "stale");
  const report = ["commit", "finish", task, attempt, turn[5], String(Number(turn[8]) * 3)];
  assert.equal(worker(...report)[1], "applied");
  assert.equal(worker(...report)[1], "duplicate");
  assert.equal(worker(...report.slice(0, -1), "bad")[1], "conflict");
  assert.deepEqual(owner("read", "receipt", task), [2, "succeeded", "receipt", task, "15"]);
});

test("M10.4 concurrent outstanding questions reject crossed task IDs and settle in reverse order", t => {
  const { call } = fixture(t);
  const owner = (...args) => call("owner", [2, ...args]);
  const worker = (...args) => call("worker", [2, ...args]);
  for (const name of ["T1", "T2"]) {
    assert.equal(owner("submit", name, name, "same")[1], "applied");
    const action = worker("read", "r", name)[4];
    const turn = worker("claim", "c", name, action);
    assert.equal(worker("ask", "q" + name, name, turn[4], turn[5], "Q" + name, "same?")[1], "applied");
  }
  assert.equal(owner("reply", "cross", "T1", "QT2", "bad")[1], "error");
  for (const name of ["T2", "T1"]) {
    assert.equal(owner("reply", "reply" + name, name, "Q" + name, name)[1], "applied");
    const action = worker("read", "ready", name)[4];
    const turn = worker("claim", "resume", name, action);
    assert.equal(turn[8], name);
    assert.equal(worker("fail", "failed" + name, name, turn[4], turn[5], "declined")[1], "applied");
    assert.equal(owner("read", "status", name)[1], "failed");
  }
});
