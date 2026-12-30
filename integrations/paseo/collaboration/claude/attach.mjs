import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const root = realpathSync(process.env.RUNNER_TEMP);
const server = realpathSync(".");
assert.ok(server.startsWith(root + sep) && server.endsWith("/packages/server"));
const dir = join(server, "src/server/agent/providers/claude");
const file = join(dir, "agent.ts");
assert.equal(realpathSync(file), file);
assert.equal(lstatSync(file).nlink, 1);
const digest = data => createHash("sha256").update(data).digest("hex");
let source = readFileSync(file, "utf8");
assert.equal(digest(source), "e6dc3471203496525d11fcecdfef666782b4ee4eb37450632cf5cf6a877dee08");
assert.equal(digest(readFileSync(join(dir, "query.ts"))), "7ffa155176ee12eb5a6c5cfea2e56f9ed85785d20175eb446959446a39c76ab0");
assert.equal(digest(readFileSync("src/utils/spawn.ts")), "eeb92be06c0aeed2a04a9b552ec3d7af4cf218a159c10dd67700d82819dfd277");
source = 'import { waitForSpawnedPid } from "../../../../utils/spawn.js";\n' + source;

function after(anchor, patch) {
  assert.equal(source.split(anchor).length, 2, "Pinned Claude provider changed");
  source = source.replace(anchor, () => anchor + patch);
}

after("  private childProcess: ChildProcess | null = null;", `
  private get akReview() {
    return Boolean(this.agentId && this.agentId === process.env.AK_CLAUDE_AGENT);
  }
  private akFailed = false;

  private akEvent(step: string, extra: Record<string, unknown>) {
    if (step === "violation") {
      if (this.akFailed) return;
      this.akFailed = true;
    }
    process.send?.({ type: "ak:claude", step, agent: this.agentId,
      pid: this.childProcess?.pid ?? null, turn: this.currentTurnId, session: this.claudeSessionId, ...extra });
  }

  private akFailure(value: unknown) {
    const text = errorToMessageString(value);
    const reason = /unknown option|invalid option|unexpected argument/i.test(text) ? "unsupported-option" :
      /authentication|login|api.key|unauthorized|401/i.test(text) ? "authentication" :
      /permission|forbidden|403/i.test(text) ? "denied" :
      /model.*not found|invalid model/i.test(text) ? "model" :
      /ECONN|connection error|network/i.test(text) ? "connection" :
      /timeout|timed out/i.test(text) ? "timeout" : "provider";
    this.akEvent("violation", { reason });
  }`);

after("    const promptSnapshot = this.planPromptSnapshot(appendedSystemPrompt, sessionBinding);", `
    if (this.akReview) {
      const model = process.env.AK_REVIEW_MODEL;
      if (model !== "qwen3:4b-instruct-2507-q4_K_M" || process.env.CI !== "true" ||
          !process.send || this.queryFactory || sessionBinding.resume ||
          !process.env.PATH || !process.env.HOME ||
          (this.runtimeSettings?.command && this.runtimeSettings.command.mode !== "default") ||
          [this.runtimeSettings?.env, this.launchEnv].some(env =>
            Object.keys(env ?? {}).some(key => key.startsWith("ANTHROPIC_") || key.startsWith("CLAUDE_")))) {
        this.akEvent("violation", { reason: "unsafe-launch" });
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
            if (/unknown option|invalid option|unexpected argument|uncaught/i.test(data)) this.akFailure(data);
          },
        },
      };
    }`);

after("            this.childProcess = child;", `
            if (this.akReview) {
              const args = child.spawnargs;
              const executable = built.options.pathToClaudeCodeExecutable;
              const pinned = executable && args.some(arg => path.isAbsolute(arg) &&
                fs.existsSync(arg) && fs.realpathSync(arg) === fs.realpathSync(executable));
              const emptyTools = args.includes("--tools=") ||
                (args.includes("--tools") && args[args.indexOf("--tools") + 1] === "");
              const strict = args.includes("--strict-mcp-config");
              if (!pinned || !emptyTools || !strict ||
                  args.some(arg => arg.includes("dangerously-skip-permissions"))) {
                this.akEvent("violation", { reason: "unsafe-argv" });
                child.kill("SIGKILL");
                throw new Error("Unverified Claude invocation");
              }
              void waitForSpawnedPid(child).then(pid => {
                if (!pid || this.childProcess !== child || child.pid !== pid) {
                  this.akEvent("violation", { reason: "missing-process" });
                  return;
                }
                this.akEvent("spawn", { pinned: true, emptyTools, strict });
              });
              child.once("error", error => this.akFailure(error));
              child.once("exit", (code, signal) => {
                if (!this.closed && this.childProcess === child && (signal || code !== 0)) {
                  this.akEvent("violation", { reason: "process-exit", code, signal });
                }
              });
            }`);

after("    this.runs.markSent(message.uuid);", `
    if (this.akReview) {
      const content = message.message.content;
      if (!clientMessageId || !this.childProcess?.pid || !Array.isArray(content) ||
          content.length !== 1 || content[0]?.type !== "text" || !content[0].text.trim() ||
          content[0].text.trimStart().startsWith("/")) {
        this.akEvent("violation", { reason: "invalid-input" });
        throw new Error("Expected one identified text input");
      }
      this.akEvent("input", { client: clientMessageId, uuid: message.uuid, turn: turnId,
        hash: createHash("sha256").update(content[0].text).digest("hex") });
    }`);

after("    const turnId = this.turnIdFor(owner);\n    const identifiers = readEventIdentifiers(message);", `
    if (this.akReview) {
      const session = "session_id" in message ? message.session_id : null;
      const uuid = "uuid" in message ? message.uuid : null;
      const turn = turnId ?? null;
      const prompt = owner.kind === "prompt" ? owner.promptId : null;
      const metadata = { session, uuid, turn, prompt };
      const hash = (text: string) => createHash("sha256").update(text).digest("hex");
      if (message.type === "system" && message.subtype === "init") {
        const { tools, mcp_servers, model, claude_code_version: version } = message;
        this.akEvent("init", { ...metadata, version, model, tools: tools?.length, servers: mcp_servers?.length });
        if (version !== "2.1.150" || tools?.length !== 0 || mcp_servers?.length !== 0 ||
            model !== process.env.AK_REVIEW_MODEL || !session) {
          this.akEvent("violation", { reason: "unexpected-init" });
          this.childProcess?.kill("SIGKILL");
          throw new Error("Unverified Claude initialization");
        }
      } else if (message.type === "assistant") {
        const content = message.message.content;
        const text = content.map(part => part.type === "text" ? part.text : "").join("");
        if (message.parent_tool_use_id || content.some(part => part.type !== "text")) {
          this.akEvent("violation", { reason: "non-text" });
        } else {
          if (message.error) this.akFailure(message.error);
          this.akEvent("assistant", { ...metadata, id: message.message.id, hash: hash(text) });
        }
      } else if (message.type === "result") {
        const ok = message.subtype === "success" && !message.is_error;
        const text = "result" in message && typeof message.result === "string" ? message.result : "";
        if (!ok) this.akFailure(text);
        this.akEvent("result", { ...metadata, ok, subtype: message.subtype, hash: hash(text),
          ...(ok && text.length <= 4096 ? { text } : {}) });
      } else if (message.type === "tool_progress" ||
                 (message.type === "system" && message.subtype === "permission_denied")) {
        this.akEvent("violation", { reason: "tool-attempt" });
      }
    }`);

after("  private async routeSdkMessageFromPump(message: SDKMessage): Promise<void> {", `
    if (this.akReview && message.type === "user") {
      const content = message.message.content;
      if (message.parent_tool_use_id || (Array.isArray(content) && content.some(part => part.type !== "text"))) {
        this.akEvent("violation", { reason: "non-text" });
      } else {
        const text = typeof content === "string" ? content :
          content.map(part => part.type === "text" ? part.text : "").join("");
        this.akEvent("replay", { session: message.session_id, uuid: message.uuid,
          hash: createHash("sha256").update(text).digest("hex") });
      }
    }`);

after('            await this.awaitRecentStderrAfterProcessExit(error);', `
            if (this.akReview) this.akFailure(error);`);
writeFileSync(file, source);
