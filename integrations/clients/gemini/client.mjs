import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { alias, digest, gateway, system } from "./gateway.mjs";

export function finalReply(rows, prompt, observed) {
  const first = rows[0], last = rows.at(-1);
  assert.ok(first?.type === "init" && typeof first.session_id === "string" && first.session_id.trim());
  assert.equal(first.model, alias);
  const user = rows[1];
  assert.ok(user?.type === "message" && user.role === "user" && user.content === prompt);
  const replies = rows.slice(2, -1);
  assert.ok(replies.length && replies.every(row => row.type === "message" && row.role === "assistant" &&
    row.delta === true && typeof row.content === "string"));
  assert.ok(last.type === "result" && last.status === "success" && last.stats?.tool_calls === 0);
  const text = replies.map(turn => turn.content).join("");
  assert.ok(text.trim());
  assert.equal(digest(text), digest(observed.text));
  const { inputTokens, outputTokens } = observed;
  assert.deepEqual([last.stats.input_tokens, last.stats.output_tokens, last.stats.total_tokens],
    [inputTokens, outputTokens, inputTokens + outputTokens]);
  return { session: digest(first.session_id), inputTokens, outputTokens, text };
}

function setup(home) {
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

export function geminiClient({ home, binary, cwd, log, observe }) {
  assert.ok([home, binary, cwd, log].every(isAbsolute));
  let started = false;
  return {
    id: "gemini-private-queue",
    async run(prompt, execution) {
      assert.ok(!started && typeof prompt === "string" && prompt.trim() && !/^[\s\-/@]/u.test(prompt));
      started = true;
      const signal = AbortSignal.any([execution.signal, AbortSignal.timeout(1_140_000)]);
      signal.throwIfAborted();
      assert.equal(process.env.GITHUB_ACTIONS, "true");
      assert.equal(realpathSync(cwd), join(dirname(realpathSync(home)), "project"));
      assert.deepEqual(readdirSync(cwd), []);
      const systemFile = setup(home);
      const local = await gateway(log, prompt, signal);
      try {
        const child = spawn(binary, ["--model", alias, "--output-format", "stream-json", "--prompt", prompt], {
          cwd, detached: true, stdio: ["ignore", "pipe", "pipe"],
          env: { HOME: home, PATH: process.env.PATH, CI: "true", NO_COLOR: "1", GEMINI_SYSTEM_MD: systemFile,
            GEMINI_CLI_TRUST_WORKSPACE: "true", GOOGLE_GEMINI_BASE_URL: local.url, GOOGLE_GENAI_API_VERSION: "v1beta" },
        });
        const exit = once(child, "close");
        function stop() {
          if (!child.pid || child.exitCode !== null || child.signalCode) return;
          try { process.kill(-child.pid, "SIGKILL"); } catch (error) {
            if (error.code !== "ESRCH") throw error;
          }
        }
        signal.addEventListener("abort", stop, { once: true });
        let stdout = "", stderr = "";
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", chunk => {
          if (stdout.length < 1048576) stdout += chunk;
          if (stdout.length >= 1048576) stop();
        });
        child.stderr.on("data", chunk => { if (stderr.length < 2048) stderr += chunk; });
        try {
          if (signal.aborted) stop();
          observe({ pid: child.pid, task: execution.taskId, attempt: execution.attemptId,
            permit: execution.grant, input: digest(prompt), phase: "launched" });
          const [code, term] = await exit;
          observe({ code, term, stdout: digest(stdout), stderr: digest(stderr), phase: "closed" });
          signal.throwIfAborted();
          if (code !== 0 || term) {
            console.error("Gemini CLI stopped", code, term, stderr.slice(0, 1000));
            throw new Error("client_exit");
          }
          const events = stdout.trim().split("\n").map(line => JSON.parse(line));
          observe({ events: events.map(event => event.type), stats: events.at(-1)?.stats });
          return finalReply(events, prompt, local.result());
        } finally {
          signal.removeEventListener("abort", stop);
          stop();
        }
      } finally {
        await local.close();
      }
    },
  };
}
