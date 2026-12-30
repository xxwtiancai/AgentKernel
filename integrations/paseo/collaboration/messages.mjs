import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const model = "qwen3:4b-instruct-2507-q4_K_M";
const context = 32_768;
const routes = new Set(["/v1/messages", "/v1/messages?beta=true"]);
export function isHeadProbe(method, url, headers) {
  return method === "HEAD" && url === "/" && headers["transfer-encoding"] === undefined &&
    (headers["content-length"] === undefined || headers["content-length"] === "0");
}
const hash = value => createHash("sha256").update(value).digest("hex");
const bounded = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
class EvidenceError extends Error {}

export function checkRemaining(remaining) {
  if (!bounded(remaining?.requests, 1, 24) || !bounded(remaining.inputTokens, context, 262_144) ||
      !bounded(remaining.outputTokens, 1, context)) throw new EvidenceError("invalid_budget");
}

function parse(data) {
  try {
    return JSON.parse(data);
  } catch {
    throw new EvidenceError("invalid_json");
  }
}

function textHashes(content) {
  if (typeof content === "string" && content.length) return [hash(content)];
  if (!Array.isArray(content) || !content.length) throw new EvidenceError("missing_text");
  return content.map(part => {
    if (part?.type !== "text" || typeof part.text !== "string") throw new EvidenceError("unsupported_block");
    return hash(part.text);
  });
}

function verifyReview(body, inputHash, previous) {
  const { messages } = body;
  const history = previous === undefined ? [] : Array.isArray(previous) ? previous : [previous];
  if (!Array.isArray(messages) || messages.length !== history.length * 2 + 1 ||
      messages[0]?.role !== "user") throw new EvidenceError("unexpected_history");
  const prefix = textHashes(messages[0].content);
  let current = prefix.pop();
  for (const [i, turn] of history.entries()) {
    const assistant = messages[2 * i + 1], next = messages[2 * i + 2];
    if (assistant?.role !== "assistant" || next?.role !== "user") throw new EvidenceError("unexpected_history");
    const answer = textHashes(assistant.content);
    if (answer.length !== 1 || current !== turn?.input || answer[0] !== turn.output ||
        current === hash("") || answer[0] === hash("")) throw new EvidenceError("changed_history");
    const following = textHashes(next.content);
    if (following.length !== 1) throw new EvidenceError("unexpected_input");
    current = following[0];
  }
  if (current !== inputHash) throw new EvidenceError("unexpected_input");
  const prior = previous;
  const system = typeof body.system === "string" ? [{ type: "text", text: body.system }] : body.system;
  textHashes(system);
  const systemHashes = system.map(({ text }) => hash(text.startsWith("x-anthropic-billing-header:")
    ? text.replace(/(cc_version=2\.1\.150\.)[0-9a-f]{3}(?=;)/g, "$1*")
      .replace(/(cch=)[0-9a-f]{5}(?=;|$)/g, "$1*")
    : text));
  return { envelope: { prefix, systemHashes }, ...(prior && { previous: prior }) };
}

export function reviewEnvelope(bytes, inputHash) {
  const body = parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  return verifyReview(body, inputHash).envelope;
}

export function inspectRequest(path, bytes, available, expected) {
  if (!routes.has(path)) throw new EvidenceError("unexpected_route");
  const body = parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (body?.model !== model) throw new EvidenceError("unexpected_model");
  if (body.stream !== true) throw new EvidenceError("stream_required");
  if (!bounded(body.max_tokens, 1, Math.min(available, context))) throw new EvidenceError("output_reservation");
  if ((body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length)) ||
      (body.tool_choice && !["none", "auto"].includes(body.tool_choice.type))) {
    throw new EvidenceError("tools_disabled");
  }
  if (body.system !== undefined) textHashes(body.system);
  if (!Array.isArray(body.messages) || body.messages.at(-1)?.role !== "user") {
    throw new EvidenceError("missing_user");
  }
  const userHashes = [];
  for (const message of body.messages) {
    if (!["user", "assistant"].includes(message?.role)) throw new EvidenceError("unexpected_role");
    const blocks = textHashes(message.content);
    if (message.role === "user") userHashes.push(blocks);
  }
  const review = expected && verifyReview(body, expected.input, expected.previous);
  if (expected && JSON.stringify(review.envelope) !== JSON.stringify(expected.envelope)) {
    throw new EvidenceError("changed_context");
  }
  return { requestHash: hash(bytes), outputLimit: body.max_tokens, inputHashes: userHashes.at(-1),
    userHashes, ...review };
}

// Ollama v0.40.26 can estimate message_start. message_delta carries final counts
// with prompt cache hits separated from the remaining input tokens.
function finalUsage(usage) {
  const cachedTokens = usage?.cache_read_input_tokens ?? 0;
  const uncached = usage?.input_tokens;
  const outputTokens = usage?.output_tokens;
  if (!bounded(cachedTokens, 0, context) || !bounded(uncached, 0, context) ||
      !bounded(outputTokens, 1, context) || !uncached && !cachedTokens ||
      uncached + cachedTokens + outputTokens > context || (usage.cache_creation_input_tokens ?? 0) !== 0) {
    throw new EvidenceError("invalid_usage");
  }
  return { inputTokens: uncached + cachedTokens, outputTokens, cachedTokens };
}

export function messageStream(onUsage) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const output = createHash("sha256");
  const outputHashes = [];
  let phase = "start", pending = "", block = "", messageHash, counts;

  function observe(frame) {
    const lines = frame.split(/\r?\n/);
    const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    if (!data) return;
    const value = parse(data);
    const events = lines.filter(line => line.startsWith("event:"));
    if (events.length !== 1 || events[0].slice(6).trim() !== value?.type || phase === "done") {
      throw new EvidenceError("invalid_event");
    }
    const index = outputHashes.length;
    switch (value.type) {
      case "ping": return;
      case "message_start": {
        const item = value.message;
        if (phase !== "start" || item?.type !== "message" || item.role !== "assistant" || item.model !== model ||
            typeof item.id !== "string" || !item.id.trim() || !Array.isArray(item.content) || item.content.length) {
          throw new EvidenceError("invalid_message");
        }
        messageHash = hash(item.id);
        phase = "between";
        return;
      }
      case "content_block_start":
        if (phase !== "between" || value.index !== index || value.content_block?.type !== "text" ||
            typeof value.content_block.text !== "string") throw new EvidenceError("invalid_block");
        block = value.content_block.text;
        phase = "text";
        return;
      case "content_block_delta":
        if (phase !== "text" || value.index !== index || value.delta?.type !== "text_delta" ||
            typeof value.delta.text !== "string") throw new EvidenceError("invalid_delta");
        block += value.delta.text;
        if (block.length > 2 ** 20) throw new EvidenceError("oversized_text");
        return;
      case "content_block_stop":
        if (phase !== "text" || value.index !== index || !block.trim()) throw new EvidenceError("invalid_text");
        outputHashes.push(hash(block));
        output.update(block);
        block = "";
        phase = "between";
        return;
      case "message_delta":
        if (phase !== "between" || !index) throw new EvidenceError("unexpected_usage");
        counts = finalUsage(value.usage);
        onUsage?.(counts);
        if (value.delta?.stop_reason !== "end_turn") throw new EvidenceError("incomplete_answer");
        phase = "stop";
        return;
      case "message_stop":
        if (phase !== "stop") throw new EvidenceError("missing_usage");
        phase = "done";
        return;
      default: throw new EvidenceError("unexpected_event");
    }
  }

  return {
    push(bytes) {
      pending += decoder.decode(bytes, { stream: true });
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop();
      if (pending.length > 2 ** 20) throw new EvidenceError("oversized_event");
      for (const frame of frames) observe(frame);
    },
    finish() {
      if ((pending + decoder.decode()).trim() || phase !== "done") throw new EvidenceError("incomplete_stream");
      return { ...counts, messageHash, outputHashes, outputHash: output.digest("hex") };
    },
  };
}
export async function startMessages(out, remaining, expected, onFirstRequest) {
  if (process.env.CI !== "true" || process.env.GITHUB_ACTIONS !== "true") {
    throw new Error("Isolated Actions job required");
  }
  checkRemaining(remaining);
  const budget = { ...remaining };
  const review = structuredClone(expected);
  const start = performance.now();
  const journal = join(out, "messages.jsonl");
  const calls = [];
  const seen = new Set();
  const violations = new Set();
  const stop = new AbortController();
  let inputTokens = 0, outputTokens = 0, active = false;
  let probes = 0;

  const server = createServer(async (req, res) => {
    function reject(status, reason) {
      violations.add(reason);
      if (res.headersSent) res.destroy();
      else res.writeHead(status).end();
    }
    if (isHeadProbe(req.method, req.url, req.headers)) {
      probes++;
      req.resume();
      res.writeHead(405).end();
      return;
    }
    if (req.method !== "POST" || !routes.has(req.url)) return reject(404, "unexpected_route");
    if (active || violations.size || calls.length >= budget.requests ||
        inputTokens + context > budget.inputTokens || outputTokens >= budget.outputTokens) {
      return reject(429, "budget_closed");
    }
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
    res.once("close", () => { if (!res.writableFinished) cancelled.abort(); });
    let failure = "invalid_request";
    try {
      if (req.headers["content-encoding"]) return reject(415, "unsupported_encoding");
      const parts = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 262_144) return reject(413, "oversized_request");
        parts.push(chunk);
      }
      const bytes = Buffer.concat(parts);
      const observed = review?.inputs ? {
        input: review.inputs[call.index], envelope: review.envelope,
        ...(call.index && { previous: calls.slice(0, -1).map((item, i) => ({
          input: review.inputs[i], output: item.outputHash,
        })) }),
      } : review;
      Object.assign(call, inspectRequest(req.url, bytes, budget.outputTokens - outputTokens, observed));
      record("request");
      if (violations.size) return reject(503, "budget_closed");
      if (call.index === 0 && onFirstRequest) {
        failure = "concurrent_submission";
        await onFirstRequest();
      }
      const signal = AbortSignal.any([stop.signal, cancelled.signal]);
      failure = "backend_error";
      const upstream = await fetch("http://127.0.0.1:11434/v1/messages", {
        method: "POST", body: bytes, redirect: "error", signal,
        headers: { "Content-Type": "application/json", "Accept-Encoding": "identity",
          "anthropic-version": "2023-06-01" },
      });
      call.status = upstream.status;
      const type = upstream.headers.get("content-type");
      if (upstream.status !== 200 || !type?.startsWith("text/event-stream")) {
        await upstream.body?.cancel();
        return reject(502, "backend_error");
      }
      failure = "unmetered_response";
      const stream = messageStream(counts => {
        Object.assign(call, counts);
        inputTokens += counts.inputTokens;
        outputTokens += counts.outputTokens;
        if (counts.outputTokens > call.outputLimit) violations.add("output_overrun");
        record("usage");
      });
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
      await pipeline(upstream.body, async function* (source) {
        for await (const chunk of source) {
          stream.push(chunk);
          yield chunk;
        }
        const result = stream.finish();
        if (seen.has(result.messageHash)) throw new EvidenceError("duplicate_message");
        seen.add(result.messageHash);
        Object.assign(call, result);
        record("response");
      }, res, { signal });
    } catch (error) {
      reject(failure === "invalid_request" ? 400 : 502, error instanceof EvidenceError ? error.message : failure);
    } finally {
      call.elapsedMs = Math.round(performance.now() - start) - call.startedMs;
      record("closed");
      active = false;
    }
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.listen(11436, "127.0.0.1");
  await once(server, "listening");
  const timer = setTimeout(() => {
    violations.add("time_limit");
    stop.abort();
    server.closeAllConnections();
  }, 1_200_000);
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
      const completed = calls.filter(call => call.outputHash !== undefined).length;
      if (!calls.length || completed !== calls.length) errors.push("missing_usage");
      return { model, probes, requests: calls.length, completed, inputTokens, outputTokens,
        calls: structuredClone(calls), violations: errors, ok: !errors.length };
    },
  };
}
