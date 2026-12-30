import assert from "node:assert/strict";
import test from "node:test";
import { clientResult, judge, openCodeConfig, cliFailure, instruction } from "./adapter.mjs";
import { hash, inspect, model, stream } from "./meter.mjs";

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
  const prelude = { type: "message_end", message: { role: "system", content: "",
    sections: { preamble: instruction, cwd: "<cwd>\n/tmp/isolated\n</cwd>" } } };
  const system = hash(instruction + "\n\n" + prelude.message.sections.cwd);
  const transcript = [rows[0], prelude, ...rows.slice(1)];
  const result = clientResult("pi", transcript, prompt);
  assert.equal(result.system, system);
  assert.equal(result.text, "任务");
  judge(result, { ...measured, system }, "任务");
  assert.throws(() => judge(result, { ...measured, system: hash("changed") }, "任务"));
  for (const altered of [
    [rows[0], prelude, ...transcript.slice(1)], [rows[0], rows[1], prelude, ...rows.slice(2)],
    transcript.with(1, { ...prelude, message: { ...prelude.message, toolsAdded: [{}] } }),
    transcript.with(1, { ...prelude, message: { ...prelude.message, sections: { preamble: "wrong" } } }),
    transcript.with(3, { type: "message_end", message: { role: "user", content: "another" } }),
    transcript.with(4, { type: "message_update", assistantMessageEvent: { type: "toolcall_start" } }),
  ]) assert.throws(() => clientResult("pi", altered, prompt));
  assert.throws(() => judge(valid, measured, "other"));
  assert.throws(() => judge({ ...valid, text: "other" }, measured, "other"));
  judge(valid, measured, "任务");
});

test("OpenCode sends only the actual user question without an instruction to summarize", () => {
  const baseURL = "http://127.0.0.1:11435/v1";
  const config = openCodeConfig(baseURL);
  assert.equal(config.agents.reviewer.steps, 2);
  assert.equal(config.providers.ollama.settings.baseURL, "");
  assert.equal(config.providers["ak-local"].settings.baseURL, baseURL);
  assert.equal(config.providers["ak-local"].settings.apiKey, "ollama");
  assert.equal(config.model, "ak-local/" + model);
  assert.equal(config.providers["ak-local"].models[model].limit.context, 32768);
  assert.throws(() => openCodeConfig("https://example.com/v1"));
  const suffix = { role: "assistant",
    content: "This is your last step: tools won't run. Reply with what you did, what's left, and what to do next." };
  const enveloped = { ...input, messages: [...input.messages, suffix] };
  assert.throws(() => inspect(enveloped, prompt, "opencode"));
  assert.equal(inspect(input, prompt, "opencode"), 32);
  assert.throws(() => inspect(enveloped, prompt, "pi"));
  for (const altered of [
    [suffix, ...input.messages], [...enveloped.messages, suffix],
    [...input.messages, { ...suffix, content: suffix.content + " " }],
    [...input.messages, { ...suffix, tool_calls: [{}] }],
    [...input.messages, { ...suffix, role: "user" }],
    [{ role: "user", content: prompt + " answer" }, suffix],
  ]) assert.throws(() => inspect({ ...input, messages: altered }, prompt, "opencode"));
});

test("A failed client reports a category without echoing untrusted error text", () => {
  const message = "Model not found: private model";
  assert.equal(cliFailure(JSON.stringify({ type: "error", error: { message } }), ""), "model_unavailable");
  assert.equal(cliFailure("not json", "private text"), "client_exit");
});

test("OpenCode binds text to its own final step, refuses retries and tool events", () => {
  const event = (type, extra) => ({ type, sessionID: "session", part: { messageID: "message", sessionID: "session", ...extra } });
  const rows = [event("step_start"), event("text", { text: "任务" }), event("step_finish", { reason: "stop" })];
  assert.equal(clientResult("opencode", rows, prompt).text, "任务");
  for (const change of [rows.slice(0, -1), rows.with(0, { ...rows[0], sessionID: "other" }),
    rows.with(1, event("text", { messageID: "other", text: "任务" })), rows.with(2, event("step_finish", { reason: "length" })),
    [...rows, event("tool_use")], [...rows, event("retry")]]) assert.throws(() => clientResult("opencode", change, prompt));
});
