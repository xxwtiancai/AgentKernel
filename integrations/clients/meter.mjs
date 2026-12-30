import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { pipeline } from "node:stream/promises";

export const model = "qwen3:4b-instruct-2507-q4_K_M";
export const hash = text => createHash("sha256").update(text).digest("hex");
const context = 32768;
function check(ok, reason) {
  if (!ok) throw new Error(reason);
}
const positive = n => Number.isSafeInteger(n) && n >= 1 && n <= context;

// OpenCode 0bca64a0 appends MAX_STEPS_PROMPT for its one-step run.
const lastStep = "5fc7e6857f4e95f500dfb7742460f4d75ff0f287d96b6aa0a80619f15fa938c8";
function question(messages, client) {
  check(Array.isArray(messages) && messages.length > 0, "history");
  const end = messages.at(-1);
  if (client !== "opencode" || end.role !== "assistant") return messages;
  check(Object.keys(end).length === 2 && typeof end.content === "string" &&
    hash(end.content) === lastStep, "unknown_postscript");
  return messages.slice(0, -1);
}

function systemHash(messages) {
  check(messages.length === 2 && messages[0].role === "system", "system_envelope");
  const body = messages[0].content;
  if (typeof body === "string") return hash(body);
  check(Array.isArray(body) && body.length === 1 && body[0].type === "text" &&
    typeof body[0].text === "string", "system_content");
  return hash(body[0].text);
}

export function inspect(input, prompt, client) {
  check(input?.model === model && input.stream === true && input.stream_options?.include_usage === true, "wrong_route");
  check((input.n ?? 1) === 1 && [input.tools, input.functions].every(t => t == null ||
    Array.isArray(t) && !t.length) && [input.tool_choice, input.function_call].every(t => t == null || t === "none"), "tools");
  const list = question(input.messages, client);
  check(Array.isArray(list) && list.length > 0 && list.slice(0, -1).every(m =>
    ["system", "developer"].includes(m.role)) && list.at(-1).role === "user", "history");
  const content = list.at(-1).content;
  check(content === prompt || (Array.isArray(content) && content.length === 1 && content[0].type === "text" &&
    content[0].text === prompt), "wrong_input");
  check(input.max_tokens == null || input.max_completion_tokens == null, "multiple_limits");
  const limit = input.max_tokens ?? input.max_completion_tokens ?? context;
  check(positive(limit), "output_limit");
  return limit;
}

export function stream() {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", text = "", stopped = false, done = false, counts, id;
  function accept(line) {
    if (!line.trim()) return;
    check(!done && line.startsWith("data:"), "invalid_frame");
    const data = line.slice(5).trimStart();
    if (data === "[DONE]") {
      check(stopped && counts, "missing_usage");
      done = true;
      return;
    }
    const chunk = JSON.parse(data);
    id ??= chunk.id;
    check(typeof id === "string" && id && chunk.id === id && chunk.model === model &&
      Array.isArray(chunk.choices) && !chunk.error && !counts, "wrong_completion");
    if (chunk.choices.length) {
      const [{ index, delta, finish_reason: reason }] = chunk.choices;
      check(!stopped && index === 0 && chunk.choices.length === 1 && delta &&
        !delta.tool_calls?.length && !delta.function_call && (!delta.role || delta.role === "assistant"), "invalid_choice");
      check(delta.content == null || typeof delta.content === "string", "invalid_text");
      text += delta.content ?? "";
      check(text.length <= 262144, "oversized_answer");
      if (reason != null) {
        check(reason === "stop" && text.trim(), "incomplete");
        stopped = true;
      }
    }
    if (chunk.usage) {
      const { prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: total } = chunk.usage;
      check(stopped && positive(inputTokens) && positive(outputTokens) && positive(total) &&
        inputTokens + outputTokens === total, "invalid_usage");
      counts = { inputTokens, outputTokens };
    }
  }
  return {
    push(bytes) {
      buffer += decoder.decode(bytes, { stream: true });
      const lines = buffer.split(/\r?\n/u);
      buffer = lines.pop();
      check(buffer.length <= 1048576, "oversized_frame");
      lines.forEach(accept);
    },
    finish() {
      check(done && !(buffer + decoder.decode()).trim(), "missing_terminal");
      return { id, text, ...counts };
    },
  };
}

export async function meter(file, prompt, client) {
  check(process.env.GITHUB_ACTIONS === "true" && process.platform === "linux" && process.getuid() !== 0,
    "isolated_runner_required");
  const start = performance.now();
  const record = (event, fields) => appendFileSync(file, JSON.stringify({ event,
    elapsedMs: Math.ceil(performance.now() - start), ...fields }) + "\n", { mode: 0o600, flush: true });
  const stop = new AbortController();
  let requests = 0, failure, observed;
  const server = createServer(async (req, res) => {
    const index = ++requests;
    const method = ["GET", "POST", "HEAD"].includes(req.method) ? req.method : "other";
    const path = ["/api/tags", "/api/show", "/v1/models", "/v1/chat/completions", "/v1/responses"]
      .includes(req.url) ? req.url : "other";
    let envelope;
    try {
      check(index === 1, "extra_request");
      check(req.method === "POST" && req.url === "/v1/chat/completions" &&
        !req.headers["content-encoding"], "wrong_path");
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        check(size <= 262144, "oversized_request");
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      const input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
      envelope = {
        roles: Array.isArray(input?.messages) ? input.messages.map(m =>
          ["user", "assistant", "system", "developer", "tool"].includes(m?.role) ? m.role : "other") : [],
        stream: input?.stream === true, usage: input?.stream_options?.include_usage === true,
        tools: Array.isArray(input?.tools) ? input.tools.length : 0,
        matchedModel: input?.model === model,
      };
      const limit = inspect(input, prompt, client);
      const system = client === "pi" ? systemHash(input.messages) : undefined;
      record("request", { request: hash(body), model, input: hash(prompt), system,
        count: input.messages.length, ...envelope, outputLimit: limit });
      const response = await fetch("http://127.0.0.1:11434/v1/chat/completions", {
        method: "POST", body, headers: { "Content-Type": "application/json" },
        signal: stop.signal, redirect: "error",
      });
      const type = response.headers.get("content-type");
      check(response.status === 200 && type?.startsWith("text/event-stream"), "provider_error");
      const parser = stream();
      res.writeHead(200, { "Content-Type": type });
      await pipeline(response.body, async function* (source) {
        for await (const bytes of source) {
          parser.push(bytes);
          yield bytes;
        }
        observed = { ...parser.finish(), system };
        const { id, text, inputTokens, outputTokens } = observed;
        record("response", { response: hash(id), output: hash(text), inputTokens, outputTokens });
        check(outputTokens <= limit, "output_overrun");
      }, res, { signal: stop.signal });
    } catch (error) {
      failure ??= /^[a-z_]+$/u.test(error.message) ? error.message : "invalid_exchange";
      record("rejected", { index, failure, method, path, envelope });
      if (res.headersSent) res.destroy();
      else res.writeHead(400).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: "http://127.0.0.1:" + server.address().port + "/v1",
    status() {
      return { requests, failure, measured: observed !== undefined };
    },
    async close() {
      stop.abort();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
    result() {
      check(requests === 1 && observed && !failure, failure ?? "missing_exchange");
      return observed;
    },
  };
}
