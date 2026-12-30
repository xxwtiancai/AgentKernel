import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const empty = createHash("sha256").update("").digest("hex");

export function verifyClaude(frames, { agent, client, input, output }) {
  const steps = frames.map(row => row.step);
  assert.deepEqual(steps.filter(label => label !== "replay"), ["spawn", "input", "init", "assistant", "result"]);
  assert.ok(steps.filter(label => label === "replay").length <= 1);
  const [spawn, sent, init, answer, result] = frames.filter(row => row.step !== "replay");
  const { pid, session } = init;
  const { uuid, turn } = sent;
  for (const value of [agent, client, session, turn, uuid, answer.id, answer.uuid, result.uuid]) {
    assert.ok(typeof value === "string" && value.trim());
  }
  for (const digest of [input, output]) {
    assert.match(digest, /^[a-f0-9]{64}$/);
    assert.notEqual(digest, empty);
  }
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  assert.equal(spawn.pinned, true);
  assert.equal(spawn.emptyTools, true);
  assert.equal(spawn.strict, true);
  assert.equal(sent.client, client);
  assert.equal(sent.hash, input);
  for (const row of frames) {
    assert.equal(row.type, "ak:claude");
    assert.equal(row.agent, agent);
    assert.equal(row.pid, pid);
    if (row !== spawn) assert.equal(row.turn, turn);
    if (row !== spawn && row !== sent || row.session) assert.equal(row.session, session);
    if (row.step === "replay") {
      assert.ok(frames.indexOf(row) > frames.indexOf(sent) && frames.indexOf(row) < frames.indexOf(result));
      assert.equal(row.uuid, uuid);
      assert.equal(row.hash, input);
    }
  }
  assert.equal(init.model, "qwen3:4b-instruct-2507-q4_K_M");
  assert.equal(init.version, "2.1.150");
  assert.equal(init.tools, 0);
  assert.equal(init.servers, 0);
  for (const row of [init, answer, result]) assert.equal(row.prompt, uuid);
  assert.equal(answer.hash, output);
  assert.equal(result.hash, output);
  assert.equal(result.ok, true);
  assert.equal(result.subtype, "success");
  return { pid, session, turn, uuid, assistant: answer.id };
}
