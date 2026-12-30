import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { responseUsage, userInputHashes } from "./meter.mjs";

const model = "qwen3:4b-instruct-2507-q4_K_M";
const usage = { input_tokens: 103, output_tokens: 16, total_tokens: 119 };
const message = { type: "message", status: "completed", role: "assistant",
  content: [{ type: "output_text", text: "private data" }] };
const event = (type, fields) => `event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`;
const complete = (extra = {}) => event("response.completed", {
  response: { model, status: "completed", usage, output: [message], ...extra },
});

test("Responses usage survives byte boundaries and CRLF without retaining user content", () => {
  const stream = responseUsage();
  const raw = ": keep-alive\n\n" + event("response.created", { response: { usage: null } }) +
    event("response.output_text.delta", { delta: '私有文本 {"output_tokens":500}' }) +
    complete() + "data: [DONE]\n\n";
  for (const byte of Buffer.from(raw.replaceAll("\n", "\r\n"))) stream.push(Uint8Array.of(byte));
  assert.deepEqual(stream.finish(), { inputTokens: 103, outputTokens: 16, tools: [], hasText: true });
});

test("Cached inputs remain in the input total", () => {
  const stream = responseUsage();
  stream.push(Buffer.from(complete({ usage: { ...usage, input_tokens_details: { cached_tokens: 60 } } })));
  assert.deepEqual(stream.finish(), { inputTokens: 103, outputTokens: 16, tools: [], hasText: true });
});

const hash = text => createHash("sha256").update(text, "utf8").digest("hex");
test("G2 corroborates a text-only Codex result using the provider response", () => {
  const meter = responseUsage(undefined, true);
  meter.push(Buffer.from(complete()));
  const row = meter.finish();
  assert.equal(row.outputHash, hash("private data"));
  assert.doesNotMatch(JSON.stringify(row), /private data/);
  const conflict = responseUsage(undefined, true);
  conflict.push(Buffer.from(complete({ output: [message, message] })));
  assert.equal(conflict.finish().invalidTool, true);
});
const inputText = text => ({ type: "input_text", text });
const tool = (id, result) => ({
  type: "function_call", name: "ak_report", status: "completed",
  call_id: id, arguments: JSON.stringify({ result }),
});

test("HP15 hashes only the latest user message and preserves part order and exact bytes", () => {
  const input = [
    { role: "user", content: "earlier" },
    { type: "message", role: "user", id: "retained", content: [inputText(" 前 "), inputText("x\ny")] },
    { role: "developer", content: "not a user message" },
    { type: "function_call_output", output: "private result" },
  ];
  assert.deepEqual(userInputHashes(input), [hash(" 前 "), hash("x\ny")]);
  input[1].content.reverse();
  assert.deepEqual(userInputHashes(input), [hash("x\ny"), hash(" 前 ")]);
  assert.deepEqual(userInputHashes("single"), [hash("single")]);
  assert.deepEqual(userInputHashes([{ role: "user", content: "single" }]), [hash("single")]);
  for (const missing of [[], [{ type: "function_call_output", output: "only" }],
    [{ role: "user", content: [] }], [{ role: "user", type: "function_call_output", content: "private" }]]) {
    assert.throws(() => userInputHashes(missing), /unsupported_user_content/);
  }
  input[1].content.push({ type: "input_image", image_url: "private" });
  assert.throws(() => userInputHashes(input), /unsupported_user_content/);
});

test("HP15 correct identifiers cannot hide swapped model inputs or tool arguments", () => {
  const wire = (body, result) => {
    const parsed = responseUsage();
    parsed.push(Buffer.from(complete({ output: [tool("call-secret", result)] })));
    return { inputHashes: userInputHashes([{ id: "same", role: "user", content: [inputText(body)] }]),
      tools: parsed.finish().tools };
  };
  const expected = { inputHashes: [hash("private input")],
    tools: [{ name: "ak_report", call: hash("call-secret"), result: hash(" 原始Answer\n"),
      normalizedResult: hash("原始answer") }] };
  const actual = wire("private input", " 原始Answer\n");
  assert.deepEqual(actual, expected);
  assert.notDeepEqual(wire("other", " 原始Answer\n"), expected);
  assert.notDeepEqual(wire("private input", "原始answer"), expected);
  assert.notEqual(wire("private input", "wrong").tools[0].normalizedResult, expected.tools[0].normalizedResult);
  assert.doesNotMatch(JSON.stringify(actual), /secret|private|Answer/);
});

test("HP15 saves completion evidence immediately even when the downstream stream stops", () => {
  const observed = [];
  const stream = responseUsage(row => observed.push(row));
  stream.push(Buffer.from(complete({ output: [tool("A", "first"), tool("B", "second")] })));
  assert.deepEqual(observed, [{ inputTokens: 103, outputTokens: 16, hasText: false, tools: [
    { name: "ak_report", call: hash("A"), result: hash("first"), normalizedResult: hash("first") },
    { name: "ak_report", call: hash("B"), result: hash("second"), normalizedResult: hash("second") },
  ] }]);
});

test("Invalid tool evidence never leaks arguments or discards completed usage", () => {
  const valid = tool("id", "secret");
  for (const invalid of [
    { ...valid, name: "private" }, { ...valid, namespace: "private" }, { ...valid, call_id: "" },
    { ...valid, status: "in_progress" }, tool("id", ["private"]), tool("id", " "), tool("id", "x".repeat(101)),
    { ...valid, arguments: '{"result":"x","private":1}' }, { ...valid, arguments: "private" },
  ]) {
    const stream = responseUsage();
    stream.push(Buffer.from(complete({ output: [invalid] })));
    assert.deepEqual(stream.finish(), { inputTokens: 103, outputTokens: 16, tools: [], hasText: false, invalidTool: true });
  }
});

test("HP15 chat requires completed assistant text and cannot hide unknown tools beside it", () => {
  for (const output of [
    undefined, [], [{ type: "reasoning" }], [{ ...message, role: "user" }],
    [{ ...message, status: "in_progress" }], [{ ...message, content: [{ type: "output_text", text: "  " }] }],
    [message, { type: "custom_tool_call", name: "private" }], [message, { type: "tool_search_call" }],
  ]) {
    const stream = responseUsage();
    stream.push(Buffer.from(complete({ output })));
    assert.deepEqual(stream.finish(), { inputTokens: 103, outputTokens: 16, tools: [], hasText: false, invalidTool: true });
  }
});

test("A tool already streamed to Codex cannot disappear or change in the final output", () => {
  const item = tool("retained", " Oak ");
  const done = event("response.output_item.done", { item });
  const stream = responseUsage();
  stream.push(Buffer.from(done + complete({ output: [item] })));
  assert.equal(stream.finish().invalidTool, undefined);
  for (const output of [[message], [tool("retained", "oak")], [tool("other", " Oak ")]]) {
    const conflict = responseUsage();
    conflict.push(Buffer.from(done + complete({ output })));
    assert.equal(conflict.finish().invalidTool, true);
  }
});

for (const [name, raw] of Object.entries({
  empty: "",
  disconnected: event("response.in_progress", { response: { usage } }),
  failed: event("response.failed", { response: { usage } }),
  incomplete: complete({ status: "incomplete" }),
  truncated: complete().slice(0, -2),
  duplicate: complete() + complete(),
  malformed: "data: {private}\n\n",
  missing: complete({ usage: null }),
  omitted: complete({ usage: { input_tokens: 103, total_tokens: 119 } }),
  inconsistent: complete({ usage: { ...usage, total_tokens: 118 } }),
  negative: complete({ usage: { ...usage, input_tokens: -1, total_tokens: 15 } }),
  fractional: complete({ usage: { ...usage, output_tokens: 0.5, total_tokens: 103.5 } }),
  otherModel: complete({ model: "other" }),
  tooLong: complete({ usage: { input_tokens: 32_768, output_tokens: 1, total_tokens: 32_769 } }),
  spoofedEvent: complete().replace("event: response.completed", "event: response.created"),
})) {
  test("Reject " + name + " evidence without disclosing the stream", () => {
    const stream = responseUsage();
    assert.throws(() => {
      stream.push(Buffer.from(raw));
      stream.finish();
    }, error => error instanceof Error && !error.message.includes("private"));
  });
}
