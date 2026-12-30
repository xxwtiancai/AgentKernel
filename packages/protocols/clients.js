/** @import { CliFormat, CliResult, CliOptions, CliSession, CliName, ClientProfile } from "../agentkernel/clients.js" */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, isAbsolute, dirname } from "node:path";
import { execPath, kill, platform } from "node:process";
import { canonical } from "../core/wire.js";
import { id } from "../core/graph.js";

const versions = { pi: "1.12.0", opencode: "2.7.0", gemini: "0.74.1" };
/** @param {string} code */
function failure(code) {
  return Object.assign(new Error("CLI session " + code), {
    code: code === "uncertain" ? "uncertain" : "failed", reason: code
  });
}

/** @param {unknown} condition */
function check(condition) {
  if (!condition) throw failure("uncertain");
}

/** @param {CliName} client @returns {ClientProfile} */
export function clientProfile(client) {
  if (typeof client !== "string" || !Object.hasOwn(versions, client)) throw failure("unsupported");
  return Object.freeze({ client, version: versions[client], turns: 1, tools: false, resume: false,
    input: "text", receipt: "final-and-exit", cancel: "interrupt",
    transport: client === "gemini" ? "generate-content" : "chat-completions" });
}

/** @param {string} value */
const hash = value => createHash("sha256").update(value).digest("hex");

/** @param {any} parts */
function content(parts) {
  if (typeof parts === "string") return parts;
  check(Array.isArray(parts) && parts.every(p => p.type === "text" && typeof p.text === "string"));
  return parts.map(/** @param {{text:string}} p */ p => p.text).join("");
}

/** @param {CliFormat} options @param {readonly unknown[]} events @param {string} prompt @returns {CliResult} */
export function readCliResult({ client: name, model, instruction }, events, prompt) {
  const rows = /** @type {Record<string, any>[]} */ (events);
  check(Array.isArray(rows) && rows.length && rows.every(r => r && typeof r.type === "string"));
  if (name === "gemini") {
    const first = rows[0], last = rows[rows.length - 1];
    check(first?.type === "init" && typeof first.session_id === "string" && first.session_id.trim());
    check(first.model === model);
    const user = rows[1];
    check(user?.type === "message" && user.role === "user" && user.content === prompt);
    const replies = rows.slice(2, -1);
    check(replies.length && replies.every(row => row.type === "message" && row.role === "assistant" &&
      row.delta === true && typeof row.content === "string"));
    check(last.type === "result" && last.status === "success" && last.stats?.tool_calls === 0);
    const text = replies.map(turn => turn.content).join("");
    check(text.trim());
    const { input_tokens: inputTokens, output_tokens: outputTokens, total_tokens: total } = last.stats;
    check([inputTokens, outputTokens, total].every(n => Number.isSafeInteger(n) && n > 0) &&
      inputTokens + outputTokens === total && total <= 32768);
    return { session: hash(first.session_id), text, inputTokens, outputTokens };
  }
  if (name === "pi") {
    const [header] = rows;
    check(header.type === "session" && typeof header.id === "string" && header.id);
    check(rows.filter(row => row.type === "session").length === 1);
    check(!rows.some(row => !["session", "agent_start", "agent_end", "agent_settled", "message_start",
      "message_end", "message_update", "turn_start", "turn_end"].includes(row.type) ||
      (row.type === "message_update" || row.assistantMessageEvent !== undefined) &&
        (!["start", "text_start", "text_delta", "text_end", "done"].includes(row.assistantMessageEvent?.type) ||
         row.assistantMessageEvent.type === "done" && row.assistantMessageEvent.reason !== "stop")));
    const ends = rows.filter(row => row.type === "message_end");
    let system;
    if (ends[0]?.message.role === "system") {
      const prelude = ends[0].message;
      ends.shift();
      check([prelude.toolsAdded, prelude.toolsRemoved].every(t => t === undefined || Array.isArray(t) && !t.length));
      const parts = [content(prelude.content)];
      for (const [key, value] of Object.entries(prelude.sections ?? {})) {
        check(["preamble", "model", "cwd"].includes(key) && typeof value === "string");
        parts.push(value);
      }
      const rendered = parts.filter(Boolean);
      check(rendered[0] === instruction);
      system = hash(rendered.join("\n\n"));
    }
    check(ends.length === 2 && ends[0].message.role === "user" && ends[1].message.role === "assistant");
    check(content(ends[0].message.content) === prompt);
    const reply = ends[1].message;
    check(reply.provider === "ollama");
    check(reply.model === model);
    check(reply.stopReason === "stop");
    const settled = rows.filter(r => r.type === "agent_settled");
    check(settled.length === 1);
    check(settled[0].aborted === false);
    check(rows.at(-1) === settled[0]);
    const closed = rows.filter(row => row.type === "agent_end");
    check(closed.length === 1);
    check(rows.indexOf(closed[0]) > rows.indexOf(ends[1]));
    const text = content(reply.content);
    check(text.trim());
    return { session: header.id, text, ...(system && { system }) };
  }
  check(name === "opencode");
  const [start] = rows;
  const message = start.part.messageID;
  check(start.type === "step_start" && typeof start.sessionID === "string" && start.sessionID);
  check(typeof message === "string" && message);
  check(rows.length >= 3 && rows.every(r => r.sessionID === start.sessionID &&
    r.part?.sessionID === start.sessionID && r.part.messageID === message));
  const finish = rows[rows.length - 1];
  check(finish.type === "step_finish" && finish.part.reason === "stop");
  const parts = rows.slice(1, -1);
  check(parts.every(r => r.type === "text" && typeof r.part.text === "string"));
  const text = parts.map(p => p.part.text).join("");
  check(text.trim());
  return { session: start.sessionID, message, text };
}

/** @param {string} url @param {CliName} client */
function endpoint(url, client) {
  const value = new URL(url);
  const suffix = client === "gemini" ? "" : "/v1";
  if (!value.port || url !== "http://127.0.0.1:" + value.port + suffix) throw failure("unsupported");
}

/** @param {string} home @param {string} alias @param {string} system */
function setup(home, alias, system) {
  const root = join(home, ".gemini");
  mkdirSync(root, { mode: 0o700, recursive: true });
  const settings = {
    general: { enableAutoUpdate: false, enableAutoUpdateNotification: false },
    privacy: { usageStatisticsEnabled: false }, telemetry: { enabled: false },
    security: { auth: { selectedType: "gateway", useExternal: true } },
    model: { name: alias, maxSessionTurns: 1, skipNextSpeakerCheck: true },
    modelConfigs: { customAliases: { [alias]: { modelConfig: { model: alias,
      generateContentConfig: { maxOutputTokens: 1024, temperature: 0 },
    } } } },
    tools: { core: [] }, context: { includeDirectoryTree: false }, hooksConfig: { enabled: false },
    admin: { mcp: { enabled: false }, extensions: { enabled: false }, skills: { enabled: false } },
  };
  const file = join(root, "system.md");
  writeFileSync(join(root, "settings.json"), JSON.stringify(settings), { mode: 0o600, flag: "wx" });
  writeFileSync(file, system, { mode: 0o600, flag: "wx" });
  return file;
}

/** @param {CliOptions} options @param {string} home @returns {{args: string[], env: Record<string,string>}} */
function prepare({ client: name, instruction, model, endpoint: url }, home) {
  if (name === "gemini") {
    return {
      args: ["--model", model, "--output-format", "stream-json", "--prompt"],
      env: { GEMINI_SYSTEM_MD: setup(home, model, instruction), GEMINI_CLI_TRUST_WORKSPACE: "true",
        GOOGLE_GEMINI_BASE_URL: url, GOOGLE_GENAI_API_VERSION: "v1beta" }
    };
  }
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

  const config = openCodeConfig(url, model, instruction);
  return { args: ["--standalone", "run", "--title", "Task review", "--format", "json",
    "--agent", "reviewer", "--model", config.model], env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) } };
}

/** @param {string} url @param {string} model @param {string} instruction */
export function openCodeConfig(url, model, instruction) {
  endpoint(url, "opencode");
  return {
    model: "ak-local/" + model, update: "disable", share: "disabled",
    permissions: [{ action: "*", resource: "*", effect: "deny" }],
    policies: [{ action: "provider.use", resource: "*", effect: "deny" },
      { action: "provider.use", resource: "ak-local", effect: "allow" },
      { action: "tool.use", resource: "*", effect: "deny" }],
    agents: { reviewer: { mode: "primary", steps: 2, system: instruction } },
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

/** @param {string} stdout @param {string} stderr */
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

/** @typedef {Parameters<CliSession["run"]>[1]} Turn */
/** @param {CliOptions} options @param {string} prompt @param {Turn} turn @param {AbortSignal} signal */
async function launch(options, prompt, turn, signal) {
  const { binary, client, observe = () => {} } = options;
  const profile = clientProfile(client);
  signal.throwIfAborted();
  const dir = mkdtempSync(join(realpathSync(options.root), "ak-client-"));
  /** @param {string[]} args @param {Record<string,string>} overrides @param {boolean} probe */
  async function invoke(args, overrides, probe) {
    signal.throwIfAborted();
    const home = join(dir, probe ? "version" : "home");
    const cwd = join(dir, probe ? "check" : "project");
    if (probe) mkdirSync(home, { mode: 0o700 });
    mkdirSync(cwd, { mode: 0o700 });
    const child = spawn(binary, args, {
      shell: false, cwd, detached: true, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: dirname(execPath) + ":/usr/bin:/bin", HOME: home, CI: "true", NO_COLOR: "1", ...overrides }
    });
    let failed = false;
    function stop() {
      failed = true;
      child.stdout.destroy();
      child.stderr.destroy();
      if (!child.pid || child.exitCode !== null || child.signalCode) return;
      try { kill(-child.pid, "SIGKILL"); } catch { /* Wait for actual exit or transport failure. */ }
    }
    /** @type {Promise<[number|null, string|null]>} */
    const done = new Promise(resolve => {
      child.once("error", () => { failed = true; });
      child.once("close", (code, term) => resolve([code, term]));
    });
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let stdout = "", stderr = "", bytes = 0;
    child.stdout.on("data", chunk => {
      bytes += chunk.byteLength;
      if (bytes > (probe ? 4096 : 4194304)) return stop();
      try { stdout += decoder.decode(chunk, { stream: true }); } catch { stop(); }
    });
    child.stderr.on("data", chunk => {
      if (stderr.length < 2048) stderr += new TextDecoder().decode(chunk.subarray(0, 2048));
    });
    for (const stream of [child.stdout, child.stderr]) stream.on("error", stop);
    signal.addEventListener("abort", stop, { once: true });
    try {
      if (signal.aborted) stop();
      try {
        observe(probe ? { phase: "version", client } : { phase: "launched", pid: child.pid,
          task: turn.taskId, attempt: turn.attemptId, permit: turn.grant, input: hash(prompt) });
      } catch { stop(); }
      const [code, term] = await done;
      signal.throwIfAborted();
      if (failed) throw failure("uncertain");
      stdout += decoder.decode();
      if (!probe) observe({ phase: "closed", code, signal: term, stdoutHash: hash(stdout), stderrHash: hash(stderr) });
      if (code !== 0 || term) {
        if (!probe) observe({ clientFailure: cliFailure(stdout, stderr) });
        throw failure(probe ? "unsupported" : "uncertain");
      }
      return stdout;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  try {
    const version = (await invoke(["--version"], {}, true)).trim();
    const expected = (client === "opencode" ? "opencode v" : "") + profile.version;
    if (version !== expected) throw failure("unsupported");
    const home = join(dir, "home");
    mkdirSync(home, { mode: 0o700 });
    const { args, env } = prepare(options, home);
    const stdout = await invoke([...args, prompt], env, false);
    const events = stdout.trim().split("\n").map(line => JSON.parse(line));
    const result = readCliResult(options, events, prompt);
    observe({ phase: "cli_events", events: events.map(event => event.type) });
    signal.throwIfAborted();
    return Object.freeze(result);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {CliOptions} input @returns {CliSession} */
export function createCliSession(input) {
  const options = { ...input };
  const { client, model, binary, instruction, root, timeoutMs = 60000, id: sessionId } = options;
  const profile = clientProfile(client);
  id(sessionId, "session");
  id(instruction, "instruction");
  endpoint(options.endpoint, client);
  if (platform !== "linux" || !isAbsolute(root) || !isAbsolute(binary) ||
      typeof model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,126}$/u.test(model) ||
      /[\u0000\p{Surrogate}]/u.test(instruction) || instruction.length > 16384 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 1200000 ||
      (options.observe !== undefined && typeof options.observe !== "function") ||
      Object.keys(options).some(key => !["id", "client", "binary", "root", "endpoint", "instruction",
        "model", "timeoutMs", "observe"].includes(key))) throw failure("unsupported");
  const closed = new AbortController();
  /** @type {{ grant:string, key:string, result:Promise<CliResult> } | undefined} */
  let run;
  /** @type {CliSession} */
  const handle = {
    id: sessionId, profile,
    async run(prompt, turn) {
      if (closed.signal.aborted) throw failure("closed");
      if (typeof prompt !== "string" || !prompt.trim()) throw failure("unsupported");
      if (/^[\s\-/]|[\u0000@\p{Surrogate}]/u.test(prompt) || prompt.length > 16384 ||
          turn.sessionId !== sessionId || turn.notes.length || turn.question !== undefined) throw failure("unsupported");
      const binding = [turn.scope, sessionId, turn.rootTaskId, turn.taskId, turn.attemptId, turn.grant];
      for (const part of binding) id(part);
      const key = canonical([...binding, hash(prompt)]);
      if (run) {
        if (run.grant !== turn.grant) throw failure("unsupported");
        if (run.key !== key) throw failure("conflict");
        return run.result;
      }
      if (turn.signal.aborted) throw failure("closed");
      const signal = AbortSignal.any([turn.signal, closed.signal, AbortSignal.timeout(timeoutMs)]);
      const context = { ...turn };
      const result = Promise.resolve().then(() => launch(options, prompt, context, signal)).catch(error => {
        if (error?.reason === "unsupported") throw failure("unsupported");
        throw failure("uncertain");
      });
      run = { grant: turn.grant, key, result };
      return result;
    },
    async close() {
      closed.abort();
      await run?.result.catch(() => {});
    }
  };
  return Object.freeze(handle);
}
