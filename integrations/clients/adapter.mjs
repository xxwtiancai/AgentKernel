import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { hash, model } from "./meter.mjs";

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
    assert.ok(!rows.some(row => /^(tool_|auto_retry|error)/u.test(row.type)));
    const ends = rows.filter(row => row.type === "message_end");
    assert.deepEqual(ends.map(row => row.message.role), ["user", "assistant"]);
    assert.equal(content(ends[0].message.content), prompt);
    const reply = ends[1].message;
    assert.equal(reply.provider, "ollama");
    assert.equal(reply.model, model);
    assert.equal(reply.stopReason, "stop");
    const settled = rows.filter(r => r.type === "agent_settled");
    assert.equal(settled.length, 1);
    assert.equal(settled[0].aborted, false);
    assert.ok(rows.indexOf(settled[0]) > rows.indexOf(ends[1]));
    return { session: header.id, text: content(reply.content) };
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
      "--no-skills", "--no-prompt-templates", "--mode", "json", "--provider", "ollama", "--model", model],
    env: { PI_CODING_AGENT_DIR: dir } };
  }
  assert.equal(name, "opencode");
  const config = {
    model: "ollama/" + model, update: "disable", share: "disabled",
    permissions: [{ action: "*", resource: "*", effect: "deny" }],
    agents: { reviewer: { mode: "primary", steps: 1, system: "Answer the supplied question without tools." } },
    providers: { ollama: { package: "@opencode/ai/providers/openai-compatible", name: "Ollama",
      settings: { baseURL: url }, models: { [model]: {
        name: model, capabilities: { tools: false, reasoning: { supported: false } },
        limit: { context: 32768, input: 30720, output: 1024 },
      } } } },
  };
  return { args: ["--standalone", "run", "--title", "Queue review", "--format", "json",
    "--agent", "reviewer", "--model", config.model], env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) } };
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
          console.error(name, "client failed", code, signal, stderr.slice(0, 900));
          throw new Error("client_exit");
        }
        context.signal.throwIfAborted();
        const events = stdout.trim().split("\n").map(line => JSON.parse(line));
        observe({ events: events.map(r => r.type) });
        return clientResult(name, events, prompt);
      } finally {
        context.signal.removeEventListener("abort", stop);
        clearTimeout(timeout);
        stop();
      }
    },
  };
}
