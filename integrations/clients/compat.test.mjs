import assert from "node:assert/strict";
import test from "node:test";
import { clientResult, judge } from "./adapter.mjs";
import { inspect, model, stream } from "./meter.mjs";

const prompt = "Find the earliest job.";
const input = { model, messages: [{ role: "user", content: prompt }], stream: true,
  stream_options: { include_usage: true }, max_tokens: 32 };
const usage = { prompt_tokens: 100, completion_tokens: 1, total_tokens: 101 };
const frame = (delta, finish_reason = null) => ({ id: "test", model,
  choices: [{ index: 0, delta, finish_reason }] });
const chunks = [frame({ role: "assistant", content: "任务" }), frame({}, "stop"),
  { id: "test", model, choices: [], usage }, "[DONE]"];
function measure(sequence) {
  const meter = stream();
  for (const item of sequence) {
    const bytes = Buffer.from("data: " + (typeof item === "string" ? item : JSON.stringify(item)) + "\n\n");
    for (const byte of bytes) meter.push(Uint8Array.of(byte));
  }
  return meter.finish();
}

test("A tool, additional user, wrong model or over-reservation cannot reach the backend", () => {
  assert.equal(inspect(input, prompt), 32);
  for (const change of [
    { model: "other" }, { messages: [...input.messages, ...input.messages] }, { tools: [{ name: "shell" }] },
    { max_tokens: 32769 }, { stream: false }, { stream_options: {} }, { n: 2 }, { functions: [{}] },
    { messages: [{ role: "user", content: prompt + " hidden" }] },
  ]) assert.throws(() => inspect({ ...input, ...change }, prompt));
});

test("Interleaved sessions, tool responses and missing, doubled or impossible counts fail closed", () => {
  const result = measure(chunks);
  assert.equal(result.text, "任务");
  assert.deepEqual([result.inputTokens, result.outputTokens], [100, 1]);
  for (const broken of [
    chunks.slice(0, -1), chunks.slice(1), chunks.with(1, frame({}, "length")),
    chunks.with(1, { ...chunks[1], id: "wrong" }), chunks.with(0, frame({ tool_calls: [{}] })),
    [chunks[0], chunks[1], "[DONE]"], [chunks[0], chunks[1], chunks[2], chunks[2], "[DONE]"],
    chunks.with(2, { ...chunks[2], usage: { ...usage, total_tokens: 1 } }),
    chunks.with(2, { ...chunks[2], usage: { prompt_tokens: 32768, completion_tokens: 1, total_tokens: 32769 } }),
  ]) assert.throws(() => measure(broken));
});

test("Pi requires the final assistant message and a settled session", () => {
  const rows = [{ type: "session", id: "pi-id" }, { type: "message_end", message: { role: "user", content: prompt } },
    { type: "message_end", message: { role: "assistant", stopReason: "stop", model, provider: "ollama",
      content: [{ type: "text", text: "任务" }] } }, { type: "agent_end" }, { type: "agent_settled", aborted: false }];
  const valid = clientResult("pi", rows, prompt);
  assert.equal(valid.session, "pi-id");
  for (const change of [rows.slice(0, -1), rows.with(4, { type: "agent_settled", aborted: true }),
    rows.with(3, { type: "tool_execution_start" }), rows.with(1, rows[2]), rows.with(2, rows[1])]) {
    assert.throws(() => clientResult("pi", change, prompt));
  }
  const measured = measure(chunks);
  assert.throws(() => judge(valid, measured, "other"));
  assert.throws(() => judge({ ...valid, text: "other" }, measured, "other"));
  judge(valid, measured, "任务");
});

test("OpenCode binds text to its own final step, refuses retries and tool events", () => {
  const event = (type, extra) => ({ type, sessionID: "session", part: { messageID: "message", sessionID: "session", ...extra } });
  const rows = [event("step_start"), event("text", { text: "任务" }), event("step_finish", { reason: "stop" })];
  assert.equal(clientResult("opencode", rows, prompt).text, "任务");
  for (const change of [rows.slice(0, -1), rows.with(0, { ...rows[0], sessionID: "other" }),
    rows.with(1, event("text", { messageID: "other", text: "任务" })), rows.with(2, event("step_finish", { reason: "length" })),
    [...rows, event("tool_use")], [...rows, event("retry")]]) assert.throws(() => clientResult("opencode", change, prompt));
});
