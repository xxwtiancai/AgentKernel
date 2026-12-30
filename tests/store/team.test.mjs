import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { job, open } from "./process.mjs";

const options = { timeout: 15_000 };
const childPath = fileURLToPath(new URL("./process.mjs", import.meta.url));

function interrupted(t, phase) {
  const dir = mkdtempSync(join(tmpdir(), "agentkernel-restart-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const child = spawnSync(process.execPath, [childPath, dir, phase], {
    encoding: "utf8", timeout: 5000, killSignal: "SIGKILL",
  });
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  const marker = JSON.parse(child.stdout);
  const received = () => readFileSync(join(dir, "receiver.jsonl"), "utf8")
    .trim().split("\n").map(line => JSON.parse(line));
  const first = received();
  assert.equal(first.length, 1);
  for (const field of ["taskId", "attemptId", "grant"]) assert.ok(first[0][field]);
  return { dir, marker, received, original: first[0] };
}

test("G1R M01.2 a completed function survives process death without another invocation", options, async t => {
  const { dir, marker, received, original } = interrupted(t, "completed");
  assert.equal(marker, "completed");
  const team = open(dir);
  try {
    const expected = { id: 0, title: "审查" };
    assert.deepEqual(await team.handle(original.taskId).result(), expected);
    const replay = await team.delegate({ ...job, input: { title: job.input.title, id: 0 } });
    assert.equal(replay.id, original.taskId);
    assert.deepEqual(await replay.result(), expected);
    await assert.rejects(team.delegate({ ...job, input: { ...job.input, id: 1 } }), { code: "conflict" });
    assert.deepEqual((await team.list()).map(item => item.id), [original.taskId]);
  } finally {
    await team.close();
  }
  assert.deepEqual(received(), [original]);
});

test("G1R M04.2 caller question and local answer name survive a process restart", options, async t => {
  const { dir, marker, received, original } = interrupted(t, "waiting");
  assert.equal(marker.text, "Approve v1?");
  assert.equal(marker.taskId, original.taskId);
  const team = open(dir);
  try {
    assert.deepEqual(team.inbox(), [marker]);
    assert.equal(team.inspect(marker.taskId).status, "waiting");
    await team.reply(marker.id, "yes");
    await team.reply(marker.id, "yes");
    assert.equal(await team.handle(marker.taskId).result(), "v1/yes");
    await assert.rejects(team.reply(marker.id, "no"), { code: "conflict" });
    assert.deepEqual(team.inbox(), []);
  } finally {
    await team.close();
  }
  const turns = received();
  assert.equal(turns.length, 2);
  assert.deepEqual(turns.map(t => t.answer), [null, "yes"]);
  assert.equal(turns[1].taskId, original.taskId);
  assert.equal(turns[1].attemptId, original.attemptId);
  assert.notEqual(turns[1].grant, original.grant);
});

test("G1R F03 a crash after the external write requires evidence before settlement", options, async t => {
  const { dir, marker, received, original } = interrupted(t, "after-write");
  assert.equal(marker, "after-write");
  const team = open(dir);
  try {
    const [pending] = await team.list();
    assert.equal(pending.id, original.taskId);
    assert.equal(pending.status, "uncertain");
    assert.equal(pending.next, "reconcile");
    assert.equal(pending.attempts[0].id, original.attemptId);
    assert.equal(pending.attempts[0].grant, original.grant);
    const replay = await team.delegate(job);
    assert.equal(replay.id, original.taskId);
    await assert.rejects(replay.result(), { code: "uncertain" });
    const proof = { ...original, outcome: "succeeded" };
    assert.throws(() => team.reconcile({ ...proof, grant: "other" }));
    assert.equal(team.status(original.taskId), "uncertain");
    team.reconcile(proof);
    assert.deepEqual(await replay.result(), original.value);
  } finally {
    await team.close();
  }
  const reopened = open(dir);
  try {
    assert.deepEqual(await reopened.handle(original.taskId).result(), { id: 0, title: "审查" });
  } finally {
    await reopened.close();
  }
  assert.deepEqual(received(), [original]);
});
