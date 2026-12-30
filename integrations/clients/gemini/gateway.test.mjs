import test from "node:test";
import assert from "node:assert/strict";
import { alias, backend, project, route, streamReply, system } from "./gateway.mjs";
import { finalReply } from "./client.mjs";

const prompt = "Which item is ready?";
const content = text => ({ role: "user", parts: [{ text }] });
const env = "<session_context>\nThis is the Gemini CLI. We are setting up the context for our chat.\n" +
  "Today's date is Monday, December 1, 2025 (formatted according to the user's locale).\n" +
  "My operating system is: linux\nThe project's temporary directory is: /tmp/work\n\n\n</session_context>";
const body = { systemInstruction: { parts: [{ text: system }] }, contents: [content(env), content(prompt)],
  tools: [{ functionDeclarations: [] }], generationConfig: { maxOutputTokens: 128, temperature: 0 } };

test("Gemini sends the entire declared system, session context and user text to one local model", () => {
  const projected = project(body, prompt);
  assert.deepEqual(projected.messages, [
    { role: "system", content: system }, { role: "user", content: env }, { role: "user", content: prompt },
  ]);
  assert.equal(projected.model, backend);
  assert.equal(projected.stream, true);
  assert.deepEqual(projected.options, { num_ctx: 32768, num_predict: 128, temperature: 0 });
  assert.equal(route("POST", "/v1beta/models/" + alias + ":streamGenerateContent?alt=sse"), true);
  for (const path of ["/v1/chat/completions", "/v1beta/models/other:streamGenerateContent?alt=sse",
    "/v1beta/models/" + alias + ":countTokens", "/v1beta/models/" + alias + ":streamGenerateContent?alt=sse&x=y"]) {
    assert.equal(route("POST", path), false);
  }
  for (const bad of [
    { contents: [content(prompt + " modified")] }, { contents: [content(env), content("unrelated"), content(prompt)] },
    { contents: [{ role: "model", parts: [{ text: prompt }] }] }, { contents: [content("other"), content(prompt)] },
    { systemInstruction: content("replacement") }, { tools: [{ functionDeclarations: [{ name: "write_file" }] }] },
    { safetySettings: [{}] }, { generationConfig: { maxOutputTokens: 32769 } },
    { generationConfig: { candidateCount: 2 } }, { generationConfig: { responseMimeType: "application/json" } },
    { contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: {} }] }] },
  ]) assert.throws(() => project({ ...body, ...bad }, prompt));
});

const event = (text, end = {}) => ({ model: backend, message: { role: "assistant", content: text }, done: false, ...end });
const last = event("", { done: true, done_reason: "stop", prompt_eval_count: 19, eval_count: 4 });
const pieces = [event("早"), event("上"), last];
async function* split(events) {
  for (const chunk of events) for (const byte of Buffer.from(JSON.stringify(chunk) + "\n")) yield Uint8Array.of(byte);
}

test("Gemini receives streamed multi-byte text and exact final Ollama usage", async () => {
  const result = {};
  const frames = await Array.fromAsync(streamReply(split(pieces), result, 128, new AbortController().signal));
  const rows = frames.map(line => JSON.parse(line.slice(6)));
  assert.ok(frames.every(line => line.startsWith("data: ") && line.endsWith("\n\n")));
  assert.deepEqual(rows.slice(0, 2).map(r => r.candidates[0].content.parts[0].text), ["早", "上"]);
  assert.equal(rows[0].usageMetadata, undefined);
  assert.equal(rows[2].candidates[0].finishReason, "STOP");
  assert.deepEqual(rows[2].usageMetadata, { promptTokenCount: 19, candidatesTokenCount: 4, totalTokenCount: 23 });
  assert.equal(result.text, "早上");
  assert.equal(result.inputTokens, 19);
  assert.equal(result.outputTokens, 4);
});

test("Missing, aborted, remote, truncated or unmetered generation cannot produce a terminal receipt", async () => {
  for (const events of [pieces.slice(0, 2), [last], [...pieces, last], [event("a", { remote_host: "other" }), last],
    [event("a", { model: "other" }), last], [event("a"), { ...last, done_reason: "length" }],
    [event("a"), { ...last, eval_count: 129 }], [event("a"), { ...last, prompt_eval_count: 32765 }],
    [event("a"), { ...last, eval_count: undefined }], [{ ...last, message: { role: "assistant", content: "a", tool_calls: [{}] } }]]) {
    const observed = {};
    await assert.rejects(Array.fromAsync(streamReply(split(events), observed, 128, new AbortController().signal)));
    assert.equal(observed.text, undefined);
  }
  const cancelled = new AbortController();
  const reply = streamReply(split(pieces), {}, 128, cancelled.signal);
  await reply.next();
  cancelled.abort();
  await assert.rejects(reply.next(), { name: "AbortError" });
});

test("The actual session, prompt, final CLI output and token totals must agree", () => {
  const rows = [{ type: "init", session_id: "session", model: alias },
    { type: "message", role: "user", content: prompt },
    { type: "message", role: "assistant", content: "早", delta: true },
    { type: "message", role: "assistant", content: "上", delta: true },
    { type: "result", status: "success", stats: { input_tokens: 19, output_tokens: 4, total_tokens: 23, tool_calls: 0 } }];
  const measured = { inputTokens: 19, outputTokens: 4, text: "早上" };
  assert.equal(finalReply(rows, prompt, measured).text, "早上");
  for (const bad of [rows.slice(0, -1), [...rows, rows.at(-1)], rows.with(1, rows[2]),
    rows.with(0, { ...rows[0], model: "unrelated" }), rows.with(3, { type: "tool_use" }),
    rows.with(4, { ...rows[4], status: "error" }), rows.with(2, { ...rows[2], content: "改" })]) {
    assert.throws(() => finalReply(bad, prompt, measured));
  }
  assert.throws(() => finalReply(rows, prompt, { ...measured, outputTokens: 7 }));
});
