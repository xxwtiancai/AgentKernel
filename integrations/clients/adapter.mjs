import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { hash, model } from "./meter.mjs";

export const instruction = "Answer the supplied queue question using only the job name. Do not call tools.";

function content(parts) {
  if (typeof parts === "string") return parts;
  assert.ok(Array.isArray(parts) && parts.every(p => p.type === "text" && typeof p.text === "string"));
  return parts.map(p => p.text).join("");
}

export function clientResult(name, rows, prompt) {
  assert.ok(rows.length > 0);
  if (name === "pi") {
    const [header] = rows;
    assert.ok(header.type === "session" && typeof header.id === "string" && header.id);
    assert.equal(rows.filter(row => row.type === "session").length, 1);
    assert.ok(!rows.some(row => /^(tool_|auto_retry|error)/u.test(row.type) ||
      /^toolcall_/u.test(row.assistantMessageEvent?.type)));
    const ends = rows.filter(row => row.type === "message_end");
    let system;
    if (ends[0]?.message.role === "system") {
      const prelude = ends.shift().message;
      assert.ok([prelude.toolsAdded, prelude.toolsRemoved].every(t => t === undefined || Array.isArray(t) && !t.length));
      const parts = [content(prelude.content)];
      for (const [key, value] of Object.entries(prelude.sections ?? {})) {
        assert.ok(["preamble", "model", "cwd"].includes(key) && typeof value === "string");
        parts.push(value);
      }
      const rendered = parts.filter(Boolean);
      assert.equal(rendered[0], instruction);
      system = hash(rendered.join("\n\n"));
    }
    assert.deepEqual(ends.map(row => row.message.role), ["user", "assistant"]);
    assert.equal(content(ends[0].message.content), prompt);
    const reply = ends[1].message;
    assert.equal(reply.provider, "ollama");
    assert.equal(reply.model, model);
    assert.equal(reply.stopReason, "stop");
    const settled = rows.filter(r => r.type === "agent_settled");
    assert.equal(settled.length, 1);
    assert.equal(settled[0].aborted, false);
    assert.equal(rows.at(-1), settled[0]);
    const closed = rows.filter(row => row.type === "agent_end");
    assert.equal(closed.length, 1);
    assert.ok(rows.indexOf(closed[0]) > rows.indexOf(ends[1]));
    return { session: header.id, text: content(reply.content), ...(system && { system }) };
  }
  assert.equal(name, "opencode");
  const [start] = rows;
  const message = start.part.messageID;
  assert.ok(start.type === "step_start" && typeof start.sessionID === "string" && start.sessionID);
  assert.ok(typeof message === "string" && message);
  assert.ok(rows.length >= 3 && rows.every(r => r.sessionID === start.sessionID &&
    r.part?.sessionID === start.sessionID && r.part.messageID === message));
  const finish = rows.at(-1);
  assert.ok(finish.type === "step_finish" && finish.part.reason === "stop");
  const parts = rows.slice(1, -1);
  assert.ok(parts.every(r => r.type === "text" && typeof r.part.text === "string"));
  return { session: start.sessionID, message, text: parts.map(p => p.part.text).join("") };
}

export function judge(observed, measured, expected) {
  assert.ok(measured.text.trim().length > 0);
  assert.equal(observed.system, measured.system);
  assert.equal(hash(observed.text), hash(measured.text));
  assert.equal(observed.text.trim(), expected);
}

function prepare(name, home, url) {
  if (name === "pi") {
    const dir = join(home, "agent");
    mkdirSync(dir, { mode: 0o700 });
    writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { ollama: {
      baseUrl: url, api: "openai-completions", apiKey: "ollama",
      models: [{ id: model, contextWindow: 32768, maxTokens: 1024 }],
    } } }), { flag: "wx", mode: 0o600 });
    return { args: ["--offline", "--no-approve", "--no-extensions", "--no-mcp", "--no-tools",
      "--no-skills", "--no-prompt-templates", "--mode", "json", "--provider", "ollama", "--model", model,
      "--system-prompt", instruction],
    env: { PI_CODING_AGENT_DIR: dir } };
  }
  assert.equal(name, "opencode");
  const config = openCodeConfig(url);
  return { args: ["--standalone", "run", "--title", "Queue review", "--format", "json",
    "--agent", "reviewer", "--model", config.model], env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) } };
}

export function openCodeConfig(url) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/v1$/u);
  return {
    model: "ak-local/" + model, update: "disable", share: "disabled",
    permissions: [{ action: "*", resource: "*", effect: "deny" }],
    policies: [{ action: "provider.use", resource: "*", effect: "deny" },
      { action: "provider.use", resource: "ak-local", effect: "allow" },
      { action: "tool.use", resource: "*", effect: "deny" }],
    agents: { reviewer: { mode: "primary", steps: 1, system: instruction } },
    providers: {
      ollama: { settings: { baseURL: "" } },
      "ak-local": {
        package: "@opencode/ai/providers/openai-compatible", name: "Metered local inference",
        settings: { baseURL: url, apiKey: "ollama", transport: "http", encoding: "none" },
        models: { [model]: {
          name: model, capabilities: { tools: false, reasoning: { supported: false } },
          limit: { context: 32768, input: 30720, output: 1024 },
        } },
      },
    },
  };
}

export function cliFailure(stdout, stderr) {
  let detail = stderr;
  for (const line of stdout.trim().split("\n")) {
    try {
      const row = JSON.parse(line);
      if (row.type === "error" && typeof row.error?.message === "string") detail = row.error.message;
    } catch {}
  }
  if (/model.*(not found|unavailable|unknown)|unknown model/iu.test(detail)) return "model_unavailable";
  if (/api.?key|credentials?|authentication/iu.test(detail)) return "provider_auth";
  if (/permission|forbidden/iu.test(detail)) return "permission";
  if (/invalid config|configuration.*invalid/iu.test(detail)) return "configuration";
  if (/context.*(limit|length|overflow)/iu.test(detail)) return "context";
  if (/provider|request|response|fetch|http/iu.test(detail)) return "provider_error";
  return "client_exit";
}

export function cliSession({ name, binary, home, cwd, url, observe }) {
  assert.ok(isAbsolute(binary) && isAbsolute(home) && isAbsolute(cwd));
  assert.match(url, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/v1$/u);
  const { args, env } = prepare(name, home, url);
  let started = false;
  return {
    id: name + "-isolated",
    async run(prompt, context) {
      assert.ok(!started && typeof prompt === "string" && prompt.trim() && !prompt.startsWith("-"));
      context.signal.throwIfAborted();
      started = true;
      const child = spawn(binary, [...args, prompt], {
        cwd, env: { PATH: process.env.PATH, HOME: home, CI: "true", NO_COLOR: "1", ...env },
        detached: true, stdio: ["ignore", "pipe", "pipe"],
      });
      const close = once(child, "close");
      function stop() {
        if (!child.pid || child.exitCode !== null || child.signalCode) return;
        try { process.kill(-child.pid, "SIGKILL"); } catch (error) {
          if (error.code !== "ESRCH") throw error;
        }
      }
      context.signal.addEventListener("abort", stop, { once: true });
      const timeout = setTimeout(stop, 1_135_000);
      let stdout = "", stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", chunk => {
        if (stdout.length < 4_194_304) stdout += chunk;
        if (stdout.length >= 4_194_304) stop();
      });
      child.stderr.on("data", chunk => { if (stderr.length < 2048) stderr += chunk; });
      try {
        observe({ pid: child.pid, task: context.taskId, attempt: context.attemptId,
          permit: context.grant, prompt: hash(prompt) });
        const [code, signal] = await close;
        observe({ code, signal, stdoutHash: hash(stdout), stderrHash: hash(stderr) });
        if (code || signal) {
          const reason = cliFailure(stdout, stderr);
          observe({ clientFailure: reason });
          throw new Error(reason);
        }
        context.signal.throwIfAborted();
        observe({ phase: "cli_events" });
        const events = stdout.trim().split("\n").map(line => JSON.parse(line));
        observe({ events: events.map(r => /^[a-z_]{1,48}$/u.test(r.type) ? r.type : "other") });
        return clientResult(name, events, prompt);
      } finally {
        context.signal.removeEventListener("abort", stop);
        clearTimeout(timeout);
        stop();
      }
    },
  };
}
