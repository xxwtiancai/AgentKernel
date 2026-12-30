import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { messageStream, inspectRequest, checkRemaining, isHeadProbe, reviewEnvelope } from "./messages.mjs";

test("Claude transport probes cannot hide a model request, query or body", () => {
  assert.equal(isHeadProbe("HEAD", "/", {}), true);
  assert.equal(isHeadProbe("HEAD", "/", { "content-length": "0" }), true);
  for (const [method, url, headers] of [
    ["GET", "/", {}], ["POST", "/", {}], ["HEAD", "/v1/messages", {}],
    ["HEAD", "/?beta=true", {}], ["HEAD", "/", { "content-length": "1" }],
    ["HEAD", "/", { "transfer-encoding": "chunked" }],
  ]) assert.equal(isHeadProbe(method, url, headers), false);
});

const model = "qwen3:4b-instruct-2507-q4_K_M";
const hash = value => createHash("sha256").update(value, "utf8").digest("hex");
const text = value => ({ type: "text", text: value });
const request = {
  model, max_tokens: 2048, stream: true, tools: [],
  messages: [{ role: "user", content: "old" }, { role: "assistant", content: "previous" },
    { role: "user", content: [text("prefix"), text(" 确认\n")] }],
};
const encode = body => Buffer.from(JSON.stringify(body));
const path = "/v1/messages";

test("A review may change only the final user block from the independent denial control", () => {
  const sample = prompt => ({ ...request, system: "same SDK instructions",
    messages: [{ role: "user", content: [text("same context"), text(prompt)] }] });
  const envelope = reviewEnvelope(encode(sample("denied")), hash("denied"));
  const expected = { input: hash("proposal"), envelope };
  assert.deepEqual(inspectRequest(path, encode(sample("proposal")), 2048, expected).envelope, envelope);
  for (const alter of [
    r => r.messages.unshift({ role: "assistant", content: "example answer" }),
    r => r.messages[0].content.unshift(text("extra text")),
    r => r.messages[0].content.push(text("extra text")),
    r => { r.system = "extra hint"; },
  ]) {
    const row = sample("proposal");
    alter(row);
    assert.throws(() => inspectRequest(path, encode(row), 2048, expected));
  }
});

test("C02 a second review must include exactly the first exchange and the new question", () => {
  const first = { ...request, system: "unchanged system",
    messages: [{ role: "user", content: [text("SDK context"), text("denied")] }] };
  const envelope = reviewEnvelope(encode(first), hash("denied"));
  const previous = { input: hash("review before"), output: hash("needs changes\n") };
  const expected = { envelope, input: hash("review after"), previous };
  const second = { ...first, messages: [
    { role: "user", content: [text("SDK context"), text("review before")] },
    { role: "assistant", content: [text("needs changes\n")] },
    { role: "user", content: [text("review after")] },
  ] };
  const read = row => inspectRequest(path, encode(row), 2048, expected);
  const observed = read(second);
  assert.deepEqual(observed.envelope, envelope);
  assert.deepEqual(observed.previous, previous);
  assert.deepEqual(observed.userHashes, [[...envelope.prefix, previous.input], [expected.input]]);
  assert.deepEqual(observed.inputHashes, [expected.input]);
  assert.doesNotMatch(JSON.stringify(observed), /SDK context|review before|needs changes|review after/);
  assert.throws(() => reviewEnvelope(encode(second), expected.input));
  assert.throws(() => inspectRequest(path, encode(second), 2048, { input: expected.input, envelope }));
  for (const corrupt of [
    row => { row.messages = row.messages.slice(-1); },
    row => { row.messages.unshift(...row.messages.slice(0, 2)); },
    row => { row.messages[0].content.shift(); },
    row => { row.messages[0].content[0] = text("spoofed context"); },
    row => { row.messages[0].content[1] = text("review after"); },
    row => { row.messages[1].role = "user"; },
    row => { row.messages[1].content = "needs changes"; },
    row => { row.messages[1].content.unshift(text("extra")); },
    row => { row.messages[2].content.unshift(text("SDK context")); },
    row => { row.messages[2].content[0] = text("review before"); },
    row => { row.system = "other"; },
  ]) {
    const row = structuredClone(second);
    corrupt(row);
    assert.throws(() => read(row));
  }
});

test("G2 Claude hashes each user block without exposing text and reserves the actual output limit", () => {
  const bytes = encode(request);
  for (const route of [path, path + "?beta=true"]) {
    const row = inspectRequest(route, bytes, 2048);
    assert.equal(row.requestHash, hash(bytes));
    assert.deepEqual(row.inputHashes, [hash("prefix"), hash(" 确认\n")]);
    assert.deepEqual(row.userHashes, [[hash("old")], row.inputHashes]);
    assert.equal(row.outputLimit, 2048);
    assert.doesNotMatch(JSON.stringify(row), /old|确认|prefix|previous/);
  }
});

test("G2 Claude disallows other paths, tools, multimodal content and unsupported model options", () => {
  for (const route of ["/v1/messages/count_tokens", "/v1/messages?beta=true&other=x", "/v1/chat",
    "/v1/messages/", "http://untrusted.example/v1/messages"]) {
    assert.throws(() => inspectRequest(route, encode(request), 2048), /unexpected_route/);
  }
  for (const change of [
    { model: model + "-cloud" }, { stream: false }, { max_tokens: 2049 }, { max_tokens: 0 },
    { tools: [{ name: "private" }] }, { tools: {} }, { tool_choice: { type: "tool", name: "private" } },
    { messages: [] }, { messages: request.messages.slice(0, 2) },
    { messages: [{ role: "user", content: [] }] }, { messages: [{ role: "user", content: [{ type: "image" }] }] },
    { messages: [{ role: "user", content: [text("pass"), { type: "tool_result" }] }] },
  ]) assert.throws(() => inspectRequest(path, encode({ ...request, ...change }), 2048));
  assert.throws(() => inspectRequest(path, encode(request), 2047), /output_reservation/);
});

test("G2 cannot reset or increase the remaining joint budget", () => {
  checkRemaining({ requests: 1, inputTokens: 32768, outputTokens: 1 });
  const remaining = { requests: 23, inputTokens: 245760, outputTokens: 31000 };
  for (const change of [{ requests: 25 }, { requests: 0 }, { inputTokens: 32767 },
    { inputTokens: 262145 }, { outputTokens: 32769 }, { outputTokens: 0 },
    { outputTokens: 0.5 }, { requests: NaN }]) {
    assert.throws(() => checkRemaining({ ...remaining, ...change }), /invalid_budget/);
  }
});

const event = (type, extra = {}) => "event: " + type + "\ndata: " + JSON.stringify({ type, ...extra }) + "\n\n";
const start = (change = {}) => event("message_start", { message: {
  type: "message", id: "private-id", role: "assistant", model, content: [],
  usage: { input_tokens: 9000, output_tokens: 0 }, ...change,
} });
const begin = index => event("content_block_start", { index, content_block: text("") });
const delta = (index, value) => event("content_block_delta", { index, delta: { type: "text_delta", text: value } });
const end = index => event("content_block_stop", { index });
const usage = { input_tokens: 9, cache_read_input_tokens: 16, output_tokens: 5 };
const report = (counts, reason = "end_turn") => event("message_delta", { delta: { stop_reason: reason }, usage: counts });
const stop = event("message_stop");
const answer = begin(0) + delta(0, "私") + delta(0, "密\n") + end(0);
const valid = start() + answer + report(usage) + stop;

test("G2 uses final Ollama usage including cached input and independently hashes exact streamed output", () => {
  const evidence = [];
  const stream = messageStream(row => evidence.push(row));
  const raw = ": keepalive\n\n" + start() + event("ping") + answer +
    begin(1) + delta(1, " second") + end(1) + report(usage) + stop;
  for (const byte of Buffer.from(raw.replaceAll("\n", "\r\n"))) stream.push(Uint8Array.of(byte));
  assert.deepEqual(evidence, [{ inputTokens: 25, outputTokens: 5, cachedTokens: 16 }]);
  const row = stream.finish();
  assert.equal(row.messageHash, hash("private-id"));
  assert.deepEqual(row.outputHashes, [hash("私密\n"), hash(" second")]);
  assert.equal(row.outputHash, hash("私密\n second"));
  assert.doesNotMatch(JSON.stringify(row), /private|second|私密/);
});

test("G2 retains usage from a measured response even when the stream ends prematurely", () => {
  const observed = [];
  const stream = messageStream(row => observed.push(row));
  stream.push(Buffer.from(start() + answer + report(usage)));
  assert.throws(() => stream.finish());
  assert.deepEqual(observed, [{ inputTokens: 25, outputTokens: 5, cachedTokens: 16 }]);
});
for (const [name, data] of Object.entries({
  missingStart: answer + report(usage) + stop,
  wrongModel: start({ model: "other" }) + answer + report(usage) + stop,
  missingId: start({ id: "" }) + answer + report(usage) + stop,
  user: start({ role: "user" }) + answer + report(usage) + stop,
  duplicateStart: start() + valid,
  duplicateDelta: start() + answer + report(usage) + report(usage) + stop,
  duplicateStop: valid + stop,
  empty: start() + begin(0) + end(0) + report(usage) + stop,
  tool: start() + event("content_block_start", { index: 0, content_block: { type: "tool_use" } }) + valid,
  wrongBlock: start() + begin(0) + delta(1, "wrong") + end(0) + report(usage) + stop,
  openBlock: start() + begin(0) + delta(0, "wrong") + report(usage) + stop,
  missingCounts: start() + answer + report(undefined) + stop,
  missingFinal: start() + answer + stop,
  incomplete: start() + answer + report(usage, "max_tokens") + stop,
  oversized: start() + answer + report({ ...usage, input_tokens: 32760 }) + stop,
  zero: start() + answer + report({ ...usage, output_tokens: 0 }) + stop,
  negative: start() + answer + report({ ...usage, cache_read_input_tokens: -1 }) + stop,
  fractional: start() + answer + report({ ...usage, output_tokens: 1.2 }) + stop,
  spoof: valid.replace("event: message_delta", "event: other"),
  error: start() + event("error") + valid,
  malformed: "data: {secret}\n\n",
  truncated: valid.slice(0, -2),
})) {
  test("G2 Claude rejects " + name, () => {
    const stream = messageStream();
    assert.throws(() => {
      stream.push(Buffer.from(data));
      stream.finish();
    }, error => error instanceof Error && !error.message.includes("secret"));
  });
}

test("A third message proves every earlier turn including the unrelated one", () => {
  const history = [{ input: hash("job"), output: hash("review") }, { input: hash("chat"), output: hash("topic") }];
  const whole = { ...request, system: "same",
    messages: ["job", "review", "chat", "topic", "next"].map((content, i) =>
      ({ role: i % 2 ? "assistant" : "user", content: [text(content)] })) };
  const envelope = reviewEnvelope(encode({ ...whole, messages: whole.messages.slice(0, 1) }), hash("job"));
  const read = sample => inspectRequest(path, encode(sample), 2048, { envelope, input: hash("next"), previous: history });
  assert.deepEqual(read(whole).previous, history);
  for (let i = 0; i < 5; i++) {
    const copy = structuredClone(whole);
    copy.messages[i].content[0].text += "x";
    assert.throws(() => read(copy));
  }
  assert.throws(() => read({ ...whole, messages: whole.messages.slice(2) }));
});
