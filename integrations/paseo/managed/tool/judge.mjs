import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const digest = value => createHash("sha256").update(value).digest("hex");

function judge(row) {
  assert.equal(row.isolated, true);
  assert.equal(row.bindingError, undefined);
  assert.equal(row.rejected, 0);
  assert.deepEqual(row.turns, ["completed", "completed"]);
  assert.deepEqual(row.settled, ["T1", "T0"]);
  assert.equal(row.tools.length, 2);
  const [a, b] = row.tools;
  assert.ok(a.thread && a.pid);
  assert.equal(a.thread, b.thread);
  assert.equal(a.pid, b.pid);
  for (const field of ["turn", "message", "call", "request", "artifact"]) {
    assert.notEqual(a[field], b[field]);
  }
  assert.deepEqual(row.queued, [a.message, b.message]);
  assert.deepEqual(row.tools.map(item => item.artifact),
    ["elm oak pine | pine elm", "apple lime pear | pear apple"].map(digest));
  assert.deepEqual(row.tools.map(item => item.result), ["oak", "lime"].map(digest));
  assert.equal(row.usage.ok, true);
  assert.equal(row.usage.model, "qwen3:4b-instruct-2507-q4_K_M");
  assert.ok(row.usage.requests >= 2 && row.usage.requests <= 24);
  assert.equal(row.usage.completed, row.usage.requests);
  assert.ok(row.usage.inputTokens > 0 && row.usage.inputTokens <= 262144);
  assert.ok(row.usage.outputTokens > 0 && row.usage.outputTokens <= 32768);
}

if (process.argv[2]) {
  judge(JSON.parse(readFileSync(process.argv[2], "utf8")));
  console.log("Two measured tool invocations on one offline Codex thread, settled in reverse.");
} else {
  const sample = {
    isolated: true, rejected: 0, turns: ["completed", "completed"], settled: ["T1", "T0"],
    queued: ["A", "B"], tools: ["A", "B"].map((message, i) => ({
      message, pid: 1, thread: "one", turn: i, request: i, call: message,
      result: digest(["oak", "lime"][i]), artifact: digest(["elm oak pine | pine elm", "apple lime pear | pear apple"][i]),
    })),
    usage: { ok: true, model: "qwen3:4b-instruct-2507-q4_K_M", requests: 4,
      completed: 4, inputTokens: 100, outputTokens: 60 },
  };
  judge(sample);
  const mutations = [
    x => x.tools.pop(), x => x.queued.reverse(), x => x.settled.reverse(),
    x => { x.tools[1].thread = "two"; }, x => { x.tools[1].pid = 2; },
    x => { x.tools[1].artifact = x.tools[0].artifact; }, x => { x.tools[0].result = digest("wrong"); },
    x => { x.tools[0].call = x.tools[1].call; }, x => { x.usage.ok = false; },
    x => { x.isolated = false; }, x => { x.usage.completed = 1; },
  ];
  for (const corrupt of mutations) {
    const row = structuredClone(sample);
    corrupt(row);
    assert.throws(() => judge(row), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: mutations.length, equivalent: true }));
}
