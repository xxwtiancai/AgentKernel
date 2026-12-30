import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { pipeline } from "node:stream/promises";

export const alias = "qwen3-4b-instruct-2507-q4-k-m";
export const backend = "qwen3:4b-instruct-2507-q4_K_M";
export const system = "Review the queue given by the user. Reply in plain text without tools.";
export const digest = data => createHash("sha256").update(data).digest("hex");
const context = 32768;
const validCount = n => Number.isSafeInteger(n) && n > 0 && n <= context;

function requireValue(ok, reason) {
  if (!ok) throw new Error(reason);
}
function fields(obj, keys, reason) {
  requireValue(obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).every(k => keys.includes(k)), reason);
}

export function route(method, url) {
  return method === "POST" && url === "/v1beta/models/" + alias + ":streamGenerateContent?alt=sse";
}

function parts(content) {
  fields(content, ["role", "parts"], "unsupported_content");
  requireValue(Array.isArray(content.parts) && content.parts.length, "missing_parts");
  return content.parts.map(part => {
    fields(part, ["text"], "unsupported_part");
    requireValue(typeof part.text === "string" && part.text.trim(), "invalid_text");
    return part.text;
  });
}

export function project(input, prompt) {
  fields(input, ["systemInstruction", "contents", "tools", "generationConfig"], "unsupported_request");
  const { contents, tools = [], systemInstruction, generationConfig: config = {} } = input;
  requireValue(Array.isArray(tools), "unsupported_tools");
  for (const group of tools) {
    fields(group, ["functionDeclarations"], "unsupported_tools");
    const functions = group.functionDeclarations ?? [];
    requireValue(Array.isArray(functions) && !functions.length, "unsupported_tools");
  }
  fields(config, ["temperature", "topP", "topK", "maxOutputTokens", "candidateCount"], "unsupported_generation");
  requireValue((config.candidateCount ?? 1) === 1 && validCount(config.maxOutputTokens), "unsupported_limit");
  const options = { num_ctx: context, num_predict: config.maxOutputTokens };
  if (config.temperature !== undefined) {
    requireValue(Number.isFinite(config.temperature) && config.temperature >= 0 && config.temperature <= 2, "temperature");
    options.temperature = config.temperature;
  }
  if (config.topP !== undefined) {
    requireValue(Number.isFinite(config.topP) && config.topP > 0 && config.topP <= 1, "top_p");
    options.top_p = config.topP;
  }
  if (config.topK !== undefined) {
    requireValue(validCount(config.topK), "top_k");
    options.top_k = config.topK;
  }
  const instructions = parts(systemInstruction);
  requireValue(instructions.length === 1 && instructions[0] === system &&
    [undefined, "user", "system"].includes(systemInstruction.role), "changed_system");
  requireValue(Array.isArray(contents) && contents.length <= 2 && contents.every(c => c.role === "user"), "history");
  const texts = contents.flatMap(parts);
  requireValue(texts.at(-1) === prompt && texts.length <= 2, "changed_prompt");
  if (texts.length === 2) {
    requireValue(/^<session_context>\nThis is the Gemini CLI\. We are setting up the context for our chat\.\nToday's date is [^\n]+\nMy operating system is: linux\nThe project's temporary directory is: \/[^\n]+\n+<\/session_context>$/u.test(texts[0]), "changed_context");
  }
  const messages = [{ role: "system", content: instructions[0] }, ...texts.map(content => ({ role: "user", content }))];
  return { model: backend, messages, options, stream: true };
}

async function* records(source, signal) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  for await (const chunk of source) {
    signal.throwIfAborted();
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    requireValue(buffer.length <= 262144, "oversized_chunk");
    for (const line of lines) {
      if (line.trim()) yield JSON.parse(line);
    }
  }
  requireValue(!(buffer + decoder.decode()).trim(), "partial_chunk");
}

function frame(text, usageMetadata) {
  const content = { role: "model", parts: text ? [{ text }] : [] };
  const candidate = { index: 0, content, ...(usageMetadata && { finishReason: "STOP" }) };
  return "data: " + JSON.stringify({ modelVersion: backend, candidates: [candidate], usageMetadata }) + "\n\n";
}

export async function* streamReply(source, observed, limit, signal) {
  let text = "", final;
  const wire = createHash("sha256");
  for await (const row of records(source, signal)) {
    signal.throwIfAborted();
    requireValue(!final && row?.model === backend && !row.error && !row.remote_host && !row.remote_model &&
      typeof row.done === "boolean", "untrusted_response");
    fields(row.message, ["role", "content"], "unsupported_response");
    const delta = row.message.content;
    requireValue(row.message.role === "assistant" && typeof delta === "string", "invalid_delta");
    text += delta;
    requireValue(text.length <= 262144, "oversized_answer");
    wire.update(JSON.stringify(row) + "\n");
    if (!row.done) {
      requireValue(!row.done_reason && row.eval_count == null && row.prompt_eval_count == null, "early_usage");
      if (delta) yield frame(delta);
      continue;
    }
    const { prompt_eval_count: inputTokens, eval_count: outputTokens } = row;
    requireValue(row.done_reason === "stop" && text.trim(), "incomplete_response");
    requireValue(validCount(inputTokens) && validCount(outputTokens) && outputTokens <= limit &&
      inputTokens + outputTokens <= context, "invalid_usage");
    const cached = row.prompt_eval_cached_count;
    requireValue(cached == null || Number.isSafeInteger(cached) && cached >= 0 && cached <= inputTokens,
      "invalid_cache_count");
    const usage = { promptTokenCount: inputTokens, candidatesTokenCount: outputTokens,
      totalTokenCount: inputTokens + outputTokens, ...(cached != null && { cachedContentTokenCount: cached }) };
    final = { inputTokens, outputTokens, frame: frame(delta, usage) };
  }
  signal.throwIfAborted();
  requireValue(final, "missing_terminal");
  Object.assign(observed, { text, inputTokens: final.inputTokens, outputTokens: final.outputTokens, wire: wire.digest("hex") });
  yield final.frame;
}

export async function gateway(file, prompt, signal) {
  requireValue(process.env.GITHUB_ACTIONS === "true" && process.platform === "linux" &&
    process.getuid() !== 0, "isolated_runner_required");
  let requests = 0, failure, completed;
  const start = performance.now();
  const record = (event, data) => appendFileSync(file, JSON.stringify({ event,
    elapsedMs: Math.ceil(performance.now() - start), ...data }) + "\n", { flush: true, mode: 0o600 });
  const stop = new AbortController();
  const server = createServer(async (req, res) => {
    const client = new AbortController();
    res.on("close", () => { if (!res.writableFinished) client.abort(); });
    const active = AbortSignal.any([signal, stop.signal, client.signal]);
    try {
      requireValue(++requests === 1, "extra_request");
      requireValue(route(req.method, req.url), "unsupported_route");
      requireValue(!req.headers.authorization && !req.headers["x-goog-api-key"] &&
        !req.headers["content-encoding"], "unexpected_headers");
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        requireValue(size <= 262144, "oversized_request");
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      const request = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      record("incoming", { request: digest(bytes), fields: Object.keys(request),
        options: Object.keys(request.generationConfig ?? {}), roles: request.contents?.map(row => row.role),
        tools: request.tools?.map(group => group.functionDeclarations?.length ?? 0) });
      const projected = project(request, prompt);
      const body = JSON.stringify(projected);
      record("request", { model: projected.model, input: digest(prompt), body: digest(body),
        parameters: projected.options, messages: projected.messages.map(m => digest(m.content)) });
      const upstream = await fetch("http://127.0.0.1:11434/api/chat", {
        method: "POST", body, signal: active, redirect: "error", headers: { "Content-Type": "application/json" },
      });
      requireValue(upstream.status === 200 && upstream.headers.get("content-type")?.startsWith("application/x-ndjson"),
        "backend_error");
      const observed = {};
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      await pipeline(upstream.body, async function* (source) {
        for await (const data of streamReply(source, observed, projected.options.num_predict, active)) yield data;
      }, res, { signal: active });
      const { text, ...usage } = observed;
      record("response", { ...usage, output: digest(text) });
      completed = observed;
    } catch (error) {
      client.abort();
      failure ??= error.name === "AbortError" ? "aborted" :
        /^[a-z_]+$/u.test(error.message) ? error.message : "invalid_exchange";
      record("rejected", { failure, path: req.url.split("?")[0].slice(0, 100), requests });
      if (res.headersSent) res.destroy();
      else res.writeHead(400).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: "http://127.0.0.1:" + server.address().port,
    result() {
      requireValue(requests === 1 && completed && !failure, failure ?? "missing_completion");
      return completed;
    },
    async close() {
      stop.abort();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  };
}
