import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { verifyClaude } from "./receipt.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const expected = { agent: "reviewer", client: "queued", input: hash("question"), output: hash("reply") };
const common = { type: "ak:claude", agent: "reviewer", pid: 42, turn: "run", session: "session" };
const frames = [
  { ...common, step: "spawn", session: null, pinned: true, emptyTools: true, strict: true },
  { ...common, step: "input", session: null, client: "queued", uuid: "user", hash: expected.input },
  { ...common, step: "init", prompt: "user", tools: 0, servers: 0,
    model: "qwen3:4b-instruct-2507-q4_K_M", version: "2.1.150" },
  { ...common, step: "replay", uuid: "user", hash: expected.input },
  { ...common, step: "assistant", prompt: "user", uuid: "answer", id: "message", hash: expected.output },
  { ...common, step: "result", prompt: "user", uuid: "end", ok: true, subtype: "success", hash: expected.output },
];

test("Match a single SDK turn to the real input and measured output", () => {
  assert.deepEqual(verifyClaude(frames, expected),
    { pid: 42, session: "session", turn: "run", uuid: "user", assistant: "message" });
});

for (const [label, corrupt] of Object.entries({
  "wrong process": f => { f[1].pid++; },
  "wrong agent": f => { f[0].agent = "writer"; },
  "wrong binary": f => { f[0].pinned = false; },
  "unknown CLI": f => { f[2].version = "2.1.151"; },
  "unexpected tools": f => { f[2].tools++; },
  "unexpected MCP": f => { f[2].servers++; },
  "wrong model": f => { f[2].model = "other"; },
  "wrong session": f => { f[5].session = "other"; },
  "wrong turn": f => { f[4].turn = "other"; },
  "wrong prompt": f => { f[4].prompt = "other"; },
  "replaced answer": f => { f[4].hash = f[5].hash = hash("other"); },
  "unrelated replay": f => { f[3].uuid = "other"; },
  "replaced question": f => { f[1].hash = f[3].hash = hash("other"); },
  "wrong queue item": f => { f[1].client = "other"; },
  "empty answer": f => { f[4].hash = f[5].hash = hash(""); },
  "failed turn": f => { f[5].ok = false; },
  "missing input": f => { f.splice(1, 1); },
  "missing final result": f => { f.pop(); },
  "out of order": f => { f.reverse(); },
  "duplicate answer": f => { f.splice(4, 0, f[4]); },
  "unexpected failure": f => { f.push({ ...common, step: "violation", reason: "non-text" }); },
})) {
  test("Reject " + label, () => {
    const altered = structuredClone(frames);
    corrupt(altered);
    assert.throws(() => verifyClaude(altered, expected), assert.AssertionError);
  });
}
