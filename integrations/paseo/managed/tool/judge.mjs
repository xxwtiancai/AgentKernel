import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const digest = value => createHash("sha256").update(value).digest("hex");
const patches = ["elm oak pine | pine elm", "apple lime pear | pear apple"];
const inputs = patches.map(value => {
  const [left, right] = value.split(" | ");
  return digest("REVIEW\nLeft list: " + left + "\nRight list: " + right +
    "\nWhich identifier appears in the left list but never in the right list? Call ak_report with only that identifier.");
});

function judge(row) {
  assert.equal(row.isolated, true);
  assert.equal(row.bindingError, undefined);
  assert.equal(row.rejected, 0);
  assert.deepEqual(row.turns, ["completed", "completed", "completed"]);
  for (const key of ["distinctAccounts", "reopened", "deniedBoth", "deniedCollect", "localProvider"]) {
    assert.equal(row[key], true);
  }
  assert.equal(row.crossChecks, 4);
  assert.deepEqual(row.settled, ["T1", "T0"]);
  assert.equal(row.tools.length, 2);
  const [a, b] = row.tools;
  assert.ok(a.thread && a.pid);
  assert.equal(a.thread, b.thread);
  assert.equal(a.pid, b.pid);
  assert.equal(row.chat.thread, a.thread);
  assert.ok(row.chat.message && row.chat.turn);
  assert.ok(!row.queued.includes(row.chat.message));
  assert.ok(!row.tools.some(item => item.turn === row.chat.turn));
  for (const field of ["turn", "message", "call", "request", "artifact"]) {
    assert.notEqual(a[field], b[field]);
  }
  assert.deepEqual(row.queued, [a.message, b.message]);
  assert.deepEqual(row.tools.map(item => item.artifact), patches.map(digest));
  assert.deepEqual(row.tools.map(item => item.result), ["oak", "lime"].map(digest));
  const wire = row.usage.calls.filter(c => c.tools.length);
  assert.equal(wire.length, row.tools.length);
  for (const [i, call] of wire.entries()) {
    assert.deepEqual(call.inputHashes, [inputs[i]]);
    assert.deepEqual(call.tools, [{ name: "ak_report", call: row.tools[i].call, result: row.tools[i].rawResult }]);
  }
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
    isolated: true, rejected: 0, turns: ["completed", "completed", "completed"], settled: ["T1", "T0"],
    distinctAccounts: true, reopened: true, deniedBoth: true, deniedCollect: true, localProvider: true,
    crossChecks: 4, chat: { message: "ordinary", thread: "one", turn: "chat" },
    queued: ["A", "B"], tools: ["A", "B"].map((message, i) => ({
      message, pid: 1, thread: "one", turn: i, request: i, call: message,
      result: digest(["oak", "lime"][i]), artifact: digest(["elm oak pine | pine elm", "apple lime pear | pear apple"][i]),
    })),
    usage: { ok: true, model: "qwen3:4b-instruct-2507-q4_K_M", requests: 2,
      completed: 2, inputTokens: 100, outputTokens: 60, calls: [] },
  };
  for (const [i, item] of sample.tools.entries()) {
    item.rawResult = item.result;
    sample.usage.calls.push({ inputHashes: [inputs[i]],
      tools: [{ name: "ak_report", call: item.call, result: item.rawResult }] });
  }
  judge(sample);
  const mutations = [
    x => x.tools.pop(), x => x.queued.reverse(), x => x.settled.reverse(),
    x => { x.tools[1].thread = "two"; }, x => { x.tools[1].pid = 2; },
    x => { x.tools[1].artifact = x.tools[0].artifact; }, x => { x.tools[0].result = digest("wrong"); },
    x => { x.tools[0].call = x.tools[1].call; }, x => { x.usage.ok = false; },
    x => { x.isolated = false; }, x => { x.usage.completed = 1; },
    x => { x.usage.calls[0].inputHashes = [inputs[1]]; },
    x => { x.usage.calls[1].tools[0].result = x.tools[0].rawResult; },
    x => { x.usage.calls[1].tools[0].call = x.tools[0].call; },
    x => { x.chat.turn = x.tools[1].turn; }, x => { x.chat.message = x.queued[0]; },
    x => { x.crossChecks--; }, x => { x.distinctAccounts = false; }, x => { x.reopened = false; },
    x => { x.deniedBoth = false; }, x => { x.deniedCollect = false; }, x => { x.localProvider = false; },
  ];
  for (const corrupt of mutations) {
    const row = structuredClone(sample);
    corrupt(row);
    assert.throws(() => judge(row), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: mutations.length, equivalent: true }));
}
