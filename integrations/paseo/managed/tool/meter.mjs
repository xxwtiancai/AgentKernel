import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { isDeepStrictEqual } from "node:util";

const model = "qwen3:4b-instruct-2507-q4_K_M";
const context = 32_768;
const inputLimit = 262_144;
const outputLimit = 32_768;
const durationMs = 20 * 60 * 1000;

const hash = text => createHash("sha256").update(text, "utf8").digest("hex");

export function userInputHashes(input) {
  if (typeof input === "string") return [hash(input)];
  if (!Array.isArray(input)) throw new Error("unsupported_user_content");
  const user = input.findLast(item => item?.role === "user");
  if (!user || (user.type !== undefined && user.type !== "message")) throw new Error("unsupported_user_content");
  if (typeof user.content === "string") return [hash(user.content)];
  if (!Array.isArray(user.content) || !user.content.length) throw new Error("unsupported_user_content");
  return user.content.map(part => {
    if (part?.type !== "input_text" || typeof part.text !== "string") throw new Error("unsupported_user_content");
    return hash(part.text);
  });
}

function toolEvidence(item) {
  if (item.name !== "ak_report" || item.status !== "completed" || item.namespace != null ||
      typeof item.call_id !== "string" || !item.call_id.trim() ||
      typeof item.arguments !== "string") throw new Error("invalid_tool_call");
  let args;
  try {
    args = JSON.parse(item.arguments);
  } catch {
    throw new Error("invalid_tool_call");
  }
  if (typeof args?.result !== "string" || !args.result.trim() || args.result.length > 100 ||
      Object.keys(args).length !== 1) {
    throw new Error("invalid_tool_call");
  }
  return { name: item.name, call: hash(item.call_id), result: hash(args.result),
    normalizedResult: hash(args.result.trim().toLowerCase()) };
}

function outputEvidence(output) {
  const tools = [];
  let hasText = false;
  if (!Array.isArray(output)) throw new Error("invalid_output");
  for (const item of output) {
    if (item?.type === "reasoning") continue;
    if (item?.type === "function_call") {
      tools.push(toolEvidence(item));
      continue;
    }
    if (item?.type !== "message" || item.status !== "completed" || item.role !== "assistant" ||
        !Array.isArray(item.content) || !item.content.length ||
        !item.content.every(part => part?.type === "output_text" && typeof part.text === "string")) {
      throw new Error("invalid_output");
    }
    hasText ||= item.content.some(part => part.text.trim().length > 0);
  }
  if (!tools.length && !hasText) throw new Error("empty_output");
  return { tools, hasText };
}

export function responseUsage(onCompletion, measureText = false) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const streamedTools = [];
  let sawItem = false;
  let invalidItem = false;
  let pending = "";
  let counts;

  function observe(frame) {
    const lines = frame.split(/\r?\n/);
    const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    if (!data || data === "[DONE]") return;
    let value;
    try {
      value = JSON.parse(data);
    } catch {
      throw new Error("invalid_event");
    }
    const type = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
    if (counts || typeof value?.type !== "string" || (type && type !== value.type)) {
      throw new Error("invalid_event_sequence");
    }
    if (["response.failed", "response.incomplete", "error"].includes(value.type)) {
      throw new Error("unsuccessful_response");
    }
    // Codex consumes item.done before Ollama sends the final output array.
    if (value.type === "response.output_item.done") {
      sawItem = true;
      const item = value.item;
      if (item?.type === "message" || item?.type === "reasoning") return;
      try {
        if (item?.type !== "function_call") throw new Error("unexpected_item");
        streamedTools.push(toolEvidence(item));
      } catch {
        invalidItem = true;
      }
      return;
    }
    if (value.type !== "response.completed") return;
    const response = value.response;
    if (response?.model !== model || response.status !== "completed") throw new Error("wrong_response");
    const { input_tokens: inputTokens, output_tokens: outputTokens, total_tokens: total } = response.usage ?? {};
    if (![inputTokens, outputTokens, total].every(n => Number.isSafeInteger(n) && n >= 0) ||
        total !== inputTokens + outputTokens || !total || total > context) throw new Error("invalid_usage");
    counts = { inputTokens, outputTokens, tools: [], hasText: false };
    try {
      Object.assign(counts, outputEvidence(response.output));
      if (measureText) {
        const messages = response.output.filter(item => item.type === "message");
        if (messages.length !== 1 || counts.tools.length) throw new Error("expected_single_message");
        counts.outputHash = hash(messages[0].content.map(part => part.text).join(""));
      }
      if (invalidItem || (sawItem && !isDeepStrictEqual(streamedTools, counts.tools))) counts.invalidTool = true;
    } catch {
      // Keep passing through the original response even when its tool evidence fails validation.
      counts.invalidTool = true;
    }
    onCompletion?.(counts);
  }

  return {
    push(bytes) {
      pending += decoder.decode(bytes, { stream: true });
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop();
      if (pending.length > 2 ** 20) throw new Error("oversized_event");
      for (const frame of frames) observe(frame);
    },
    finish() {
      if ((pending + decoder.decode()).trim() || !counts) throw new Error("missing_usage");
      return counts;
    },
  };
}

export async function startMeter(out = process.argv[2], measureText = false,
  budget = { requests: 24, inputTokens: inputLimit, outputTokens: outputLimit }) {
  if (process.env.CI !== "true") throw new Error("Isolated Actions job required");
  if (!Number.isSafeInteger(budget.requests) || budget.requests < 1 || budget.requests > 24 ||
      !Number.isSafeInteger(budget.inputTokens) || budget.inputTokens < context || budget.inputTokens > inputLimit ||
      !Number.isSafeInteger(budget.outputTokens) || budget.outputTokens < 1 || budget.outputTokens > outputLimit) {
    throw new Error("Invalid remaining budget");
  }
  const journal = join(out, "meter.jsonl");
  const start = performance.now();
  const calls = [];
  const violations = new Set();
  const stop = new AbortController();
  let inputTokens = 0;
  let outputTokens = 0;
  let active = false;

  const server = createServer(async (req, res) => {
    const reject = (code, reason) => {
      violations.add(reason);
      if (res.headersSent) res.destroy();
      else res.writeHead(code).end();
    };
    if (req.method !== "POST" || req.url !== "/v1/responses") return reject(404, "unexpected_route");
    if (active || violations.size || calls.length >= budget.requests || inputTokens + context > budget.inputTokens ||
        outputTokens >= budget.outputTokens) return reject(429, "budget_closed");
    active = true;
    const call = { index: calls.length, startedMs: Math.round(performance.now() - start), tools: [] };
    calls.push(call);
    function record(phase) {
      try {
        appendFileSync(journal, JSON.stringify({ ...call, phase, violations: [...violations] }) + "\n",
          { flush: true, mode: 0o600 });
      } catch {
        violations.add("journal_error");
      }
    }
    const cancelled = new AbortController();
    res.once("close", () => {
      if (!res.writableFinished) cancelled.abort();
    });
    let failure = "invalid_request";
    try {
      const parts = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 262_144) return reject(413, "oversized_request");
        parts.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
      if (body?.model !== model || body.stream !== true || req.headers["content-encoding"]) {
        return reject(400, "unexpected_request");
      }
      call.inputHashes = userInputHashes(body.input);
      if (measureText && body.tools?.length) return reject(400, "tools_disabled");
      // In v0.40.26 Ollama maps max_output_tokens to num_predict. Reserve one whole
      // context for input and serialize calls until this response reports actual usage.
      const remaining = Math.min(4096, budget.outputTokens - outputTokens);
      body.max_output_tokens ??= remaining;
      if (!Number.isSafeInteger(body.max_output_tokens) || body.max_output_tokens < 1 ||
          body.max_output_tokens > remaining) return reject(400, "output_reservation");
      call.outputLimit = body.max_output_tokens;
      record("request");
      failure = "backend_error";
      const signal = AbortSignal.any([stop.signal, cancelled.signal]);
      const upstream = await fetch("http://127.0.0.1:11434/v1/responses", {
        method: "POST", signal, redirect: "error", body: JSON.stringify(body),
        headers: { "Content-Type": "application/json", "Accept-Encoding": "identity" },
      });
      call.status = upstream.status;
      const type = upstream.headers.get("content-type");
      if (!upstream.ok || !type?.startsWith("text/event-stream")) {
        violations.add("backend_error");
        res.writeHead(upstream.status, type ? { "Content-Type": type } : {});
        if (upstream.body) await pipeline(upstream.body, res, { signal });
        else res.end();
        return;
      }
      failure = "unmetered_response";
      const usage = responseUsage(counts => {
        Object.assign(call, counts);
        inputTokens += counts.inputTokens;
        outputTokens += counts.outputTokens;
        if (counts.invalidTool) violations.add("invalid_tool_call");
        if (counts.outputTokens > call.outputLimit) violations.add("output_overrun");
        record("response");
      }, measureText);
      res.writeHead(upstream.status, { "Content-Type": type, "Cache-Control": "no-store" });
      await pipeline(upstream.body, async function* (source) {
        for await (const bytes of source) {
          usage.push(bytes);
          yield bytes;
        }
        usage.finish();
      }, res, { signal });
    } catch {
      reject(502, failure);
    } finally {
      call.elapsedMs = Math.round(performance.now() - start) - call.startedMs;
      record("closed");
      active = false;
    }
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.listen(11435, "127.0.0.1");
  await once(server, "listening");
  const timer = setTimeout(() => {
    violations.add("time_limit");
    stop.abort();
    server.closeAllConnections();
  }, durationMs);
  return {
    async close() {
      clearTimeout(timer);
      if (active) violations.add("unfinished_request");
      stop.abort();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
    summary() {
      const errors = [...violations];
      const completed = calls.filter(call => call.outputTokens !== undefined).length;
      if (!calls.length || completed !== calls.length) errors.push("missing_usage");
      return { model, requests: calls.length, completed, inputTokens, outputTokens,
        calls: structuredClone(calls), violations: errors, ok: !errors.length };
    },
  };
}
