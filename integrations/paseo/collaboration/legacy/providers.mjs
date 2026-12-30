import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants, copyFileSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_OS, "Linux");
const server = realpathSync(".");
assert.ok(server.startsWith(realpathSync(process.env.RUNNER_TEMP) + sep) && server.endsWith("/packages/server"));
const dir = join(server, "src/server/agent/providers");
const codex = join(dir, "codex-app-server-agent.ts");
const claude = join(dir, "claude/agent.ts");

function pinned(path, digest) {
  assert.equal(realpathSync(path), path);
  assert.equal(lstatSync(path).nlink, 1);
  const source = readFileSync(path, "utf8");
  assert.equal(createHash("sha256").update(source).digest("hex"), digest, path);
  return source;
}
const writer = pinned(codex, "3423f72667b9a70bd9777128f4d85e6c1e201978ae3eb3d280a56e2523493736");
let reviewer = pinned(claude, "faabd13892b593540937182fcd0df3d6d5d1dc1583def7f64d58af90bef0c0a2");
pinned(join(dir, "claude/query.ts"), "3b08d28b72e1daaff7f0a43040dcb8842329af76b40044583a2b56353178767e");
pinned(join(dir, "codex/app-server-transport.ts"), "770bccb4a6346364ae430762663fadcd2fb6e4b453ee8f9508a3668a75c4f149");
pinned(join(server, "src/utils/spawn.ts"), "eeb92be06c0aeed2a04a9b552ec3d7af4cf218a159c10dd67700d82819dfd277");
pinned(join(server, "src/server/websocket-server.ts"), "4b63250e07c389d4b2f4e4710e7188956fa9d6ee543274092e4d729f30e0b2ef");

function replace(source, anchor, changed) {
  assert.equal(source.split(anchor).length, 2, "Expected one legacy provider hook");
  return source.replace(anchor, () => changed);
}
function after(anchor, extra) {
  reviewer = replace(reviewer, anchor, anchor + extra);
}

after("  private childProcess: ChildProcess | null = null;", `
  private akReview?: ForegroundReview;
  private akSpawn?: Promise<void>;`);
after("    this.agentId = options.agentId;", `
    if (this.agentId && this.agentId === process.env.AK_CLAUDE_AGENT) {
      this.akReview = new ForegroundReview(this.agentId, (frame: object) => process.send!(frame));
    }`);
after("    const promptSnapshot = this.planPromptSnapshot(appendedSystemPrompt, sessionBinding);", `
    if (this.akReview) {
      const model = process.env.AK_REVIEW_MODEL;
      if (model !== "qwen3:4b-instruct-2507-q4_K_M" || process.env.CI !== "true" ||
          !process.send || this.queryFactory || sessionBinding.resume || !process.env.PATH || !process.env.HOME ||
          (this.runtimeSettings?.command && this.runtimeSettings.command.mode !== "default") ||
          [this.runtimeSettings?.env, this.launchEnv].some(env =>
            Object.keys(env ?? {}).some(key => key.startsWith("ANTHROPIC_") || key.startsWith("CLAUDE_")))) {
        this.akReview.violation("unsafe-launch");
        throw new Error("Invalid review session");
      }
      this.lastOptionsModel = model;
      return {
        promptSnapshot, mcpPlan: { external: { status: "none" }, paseoMcpServer: null },
        options: {
          cwd: this.config.cwd, pathToClaudeCodeExecutable: claudeBinary, model,
          ...sessionBinding, includePartialMessages: true,
          systemPrompt: "You are a code reviewer. Reply in plain text using only the supplied material.",
          tools: [], disallowedTools: ["*"], strictMcpConfig: true, settingSources: [],
          permissionMode: "dontAsk", thinking: { type: "disabled" },
          extraArgs: { "replay-user-messages": null, "disable-slash-commands": null },
          env: {
            PATH: process.env.PATH, HOME: process.env.HOME, CI: "true", TERM: "dumb",
            ANTHROPIC_AUTH_TOKEN: "ollama", ANTHROPIC_API_KEY: "", ANTHROPIC_MODEL: model,
            ANTHROPIC_BASE_URL: "http://127.0.0.1:11436",
            CLAUDE_CODE_MAX_OUTPUT_TOKENS: "2048", MAX_THINKING_TOKENS: "0",
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1",
            DISABLE_NON_ESSENTIAL_MODEL_CALLS: "1", DISABLE_ERROR_REPORTING: "1",
            DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
          },
          stderr: data => {
            if (/unknown option|invalid option|unexpected argument|uncaught/i.test(data)) {
              this.akReview?.violation("unsupported-option");
            }
          },
        },
      };
    }`);
after("            this.childProcess = child;", `
            const review = this.akReview;
            if (review) {
              this.akSpawn = waitForSpawnedPid(child).then(pid => {
                try {
                  review.spawn(pid, child.spawnargs, built.options.pathToClaudeCodeExecutable);
                } catch {
                  review.violation("unverified-process");
                  child.kill("SIGKILL");
                }
              });
              child.once("error", () => review.violation("process-error"));
              child.once("exit", (code, signal) => {
                if (!this.closed && this.childProcess === child && (signal || code !== 0)) {
                  review.violation("process-exit");
                }
              });
            }`);
reviewer = replace(reviewer, "      await this.ensureQuery();\n      if (cancelIssued) {", `      await this.ensureQuery();
      if (this.akReview) await this.akSpawn;
      if (cancelIssued) {`);
reviewer = replace(reviewer, "      this.input.push(sdkMessage);", `      this.akReview?.input(this.childProcess?.pid, turnId, options?.clientMessageId, sdkMessage);
      this.input.push(sdkMessage);`);
after("  private async routeSdkMessageFromPump(message: SDKMessage): Promise<void> {", `
    this.akReview?.observe(this.childProcess?.pid, this.activeForegroundTurnId, message);`);
after("            await this.awaitRecentStderrAfterProcessExit(error);", `
            this.akReview?.violation("process-error");`);

copyFileSync(new URL("./claude.mjs", import.meta.url), join(dir, "claude/ak-review.mjs"), constants.COPYFILE_EXCL);
writeFileSync(claude, `import { ForegroundReview } from "./ak-review.mjs";
import { waitForSpawnedPid } from "../../../../utils/spawn.js";
` + reviewer);
writeFileSync(codex, replace(writer, "      threadId: this.currentThreadId,\n      input,\n    };", `      threadId: this.currentThreadId,
      input,
      ...(options?.clientMessageId ? { clientUserMessageId: options.clientMessageId } : {}),
    };`));
await import("../../managed/codex-input/instrument.mjs");
await import("../codex.mjs");
