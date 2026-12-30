import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const empty = createHash("sha256").update("").digest("hex");

export function verifyClaude(frames, { agent, client, input, output, previous }) {
  const current = frames.filter(row => row.step !== "replay");
  assert.ok(frames.length - current.length <= 1);
  const continued = previous !== undefined;
  const steps = current.map(row => row.step);
  if (continued) {
    assert.ok(previous && typeof previous === "object");
    assert.deepEqual(steps, steps.includes("init")
      ? ["input", "init", "assistant", "result"] : ["input", "assistant", "result"]);
  } else {
    assert.deepEqual(steps, ["spawn", "input", "init", "assistant", "result"]);
  }
  const spawn = continued ? undefined : current[0];
  const sent = current[continued ? 0 : 1];
  const init = current.find(row => row.step === "init");
  const answer = current.at(-2);
  const result = current.at(-1);
  const { pid, session } = continued ? previous : init;
  const { uuid, turn } = sent;
  for (const value of [agent, client, session, turn, uuid, answer.id, answer.uuid, result.uuid]) {
    assert.ok(typeof value === "string" && value.trim());
  }
  for (const digest of [input, output]) {
    assert.match(digest, /^[a-f0-9]{64}$/);
    assert.notEqual(digest, empty);
  }
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  if (continued) {
    const prior = [session, previous.turn, previous.uuid, previous.assistant];
    for (const value of prior) assert.ok(typeof value === "string" && value.trim());
    const ids = [...prior, turn, uuid, answer.id, answer.uuid, result.uuid];
    assert.equal(new Set(ids).size, ids.length);
  } else {
    assert.equal(spawn.pinned, true);
    assert.equal(spawn.emptyTools, true);
    assert.equal(spawn.strict, true);
  }
  assert.equal(sent.client, client);
  assert.equal(sent.hash, input);
  for (const row of frames) {
    assert.equal(row.type, "ak:claude");
    assert.equal(row.agent, agent);
    assert.equal(row.pid, pid);
    if (row !== spawn) assert.equal(row.turn, turn);
    if (continued || (row !== spawn && row !== sent) || row.session) assert.equal(row.session, session);
    if (row.step === "replay") {
      assert.ok(frames.indexOf(row) > frames.indexOf(sent) && frames.indexOf(row) < frames.indexOf(result));
      assert.equal(row.uuid, uuid);
      assert.equal(row.hash, input);
    }
  }
  if (init) {
    assert.equal(init.model, "qwen3:4b-instruct-2507-q4_K_M");
    assert.equal(init.version, "2.1.150");
    assert.equal(init.tools, 0);
    assert.equal(init.servers, 0);
    assert.equal(init.prompt, uuid);
  }
  assert.equal(answer.prompt, uuid);
  assert.equal(result.prompt, uuid);
  assert.equal(answer.hash, output);
  assert.equal(result.hash, output);
  assert.equal(result.ok, true);
  assert.equal(result.subtype, "success");
  return { pid, session, turn, uuid, assistant: answer.id };
}
