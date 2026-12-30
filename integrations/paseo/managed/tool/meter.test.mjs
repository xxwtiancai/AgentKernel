import test from "node:test";
import assert from "node:assert/strict";
import { responseUsage } from "./meter.mjs";

const model = "qwen3:4b-instruct-2507-q4_K_M";
const usage = { input_tokens: 103, output_tokens: 16, total_tokens: 119 };
const event = (type, fields) => `event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`;
const complete = (extra = {}) => event("response.completed", {
  response: { model, status: "completed", usage, ...extra },
});

test("Responses usage survives byte boundaries and CRLF without retaining user content", () => {
  const stream = responseUsage();
  const raw = ": keep-alive\n\n" + event("response.created", { response: { usage: null } }) +
    event("response.output_text.delta", { delta: '私有文本 {"output_tokens":500}' }) +
    complete({ output: ["private data"] }) + "data: [DONE]\n\n";
  for (const byte of Buffer.from(raw.replaceAll("\n", "\r\n"))) stream.push(Uint8Array.of(byte));
  assert.deepEqual(stream.finish(), { inputTokens: 103, outputTokens: 16 });
});

test("Cached inputs remain in the input total", () => {
  const stream = responseUsage();
  stream.push(Buffer.from(complete({ usage: { ...usage, input_tokens_details: { cached_tokens: 60 } } })));
  assert.deepEqual(stream.finish(), { inputTokens: 103, outputTokens: 16 });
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
