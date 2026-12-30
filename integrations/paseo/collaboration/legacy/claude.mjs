import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";

const hash = value => createHash("sha256").update(value).digest("hex");
const model = "qwen3:4b-instruct-2507-q4_K_M";

function body(event) {
  if (event.parent_tool_use_id) return;
  const content = event.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content) && content.length &&
      content.every(part => part.type === "text" && typeof part.text === "string")) {
    return content.map(part => part.text).join("");
  }
}

export class ForegroundReview {
  #pid;
  #session = null;
  #pending;
  #failed = false;

  constructor(agent, send) {
    this.emit = (step, fields) => send({ type: "ak:claude", agent, step, pid: this.#pid,
      session: this.#session, turn: this.#pending?.turn, ...fields });
  }

  violation(reason) {
    if (!this.#failed) this.emit("violation", { reason });
    this.#failed = true;
  }

  #check(ok, reason) {
    if (!ok || this.#failed) {
      this.violation(reason);
      throw new Error("Invalid foreground review");
    }
  }

  spawn(pid, args, executable) {
    this.#check(!this.#pid && Number.isSafeInteger(pid) && pid > 0, "missing-process");
    const pinned = executable && args.some(arg => isAbsolute(arg) && existsSync(arg) &&
      realpathSync(arg) === realpathSync(executable));
    const tools = args.filter(arg => arg === "--tools" || arg.startsWith("--tools="));
    const emptyTools = tools.length === 1 && (tools[0] === "--tools=" ||
      (tools[0] === "--tools" && args[args.indexOf("--tools") + 1] === ""));
    const strict = args.includes("--strict-mcp-config");
    this.#check(pinned && emptyTools && strict &&
      !args.some(arg => arg.includes("dangerously-skip-permissions")), "unsafe-argv");
    this.#pid = pid;
    this.emit("spawn", { pinned, emptyTools, strict });
  }

  input(pid, turn, client, event) {
    const text = body(event);
    this.#check(pid && pid === this.#pid && turn && client && !this.#pending &&
      event.type === "user" && event.uuid && Array.isArray(event.message?.content) && event.message.content.length === 1 &&
      text?.trim() && !text.trimStart().startsWith("/"), "invalid-input");
    this.#pending = { turn, uuid: event.uuid, hash: hash(text), waiting: "replay" };
    this.emit("input", { client, uuid: event.uuid, hash: this.#pending.hash });
  }

  observe(pid, turn, event) {
    const { type, subtype, session_id: session, uuid } = event;
    this.#check(type !== "tool_progress" && subtype !== "permission_denied" &&
      !event.parent_tool_use_id, "tool-attempt");
    const init = type === "system" && subtype === "init";
    if (!init && !["user", "assistant", "result"].includes(type)) return;
    const input = this.#pending;
    this.#check(input && pid === this.#pid && turn === input.turn &&
      session && (this.#session === session || (init && !this.#session)), "foreign-event");
    const prompt = input.uuid;
    if (init) {
      const { claude_code_version: version, tools, mcp_servers: servers } = event;
      this.#check(!input.initialized && input.waiting === "replay" &&
        event.model === model && version === "2.1.150" &&
        Array.isArray(tools) && !tools.length && Array.isArray(servers) && !servers.length, "unexpected-init");
      this.#session = session;
      input.initialized = true;
      this.emit("init", { uuid, prompt, version, model, tools: tools.length, servers: servers.length });
      return;
    }
    const text = type === "result" ? event.result : body(event);
    this.#check(typeof text === "string" && text.length && !event.error, "non-text");
    const digest = hash(text);
    if (type === "user") {
      this.#check(event.isReplay === true, "unmarked-replay");
      this.#check(input.waiting === "replay" &&
        uuid === prompt && digest === input.hash, "invalid-replay");
      input.waiting = "assistant";
      this.emit("replay", { uuid, hash: digest });
    } else if (type === "assistant") {
      this.#check(input.waiting === "assistant" && uuid && event.message.id, "unbound-assistant");
      input.waiting = "result";
      input.answer = digest;
      this.emit("assistant", { uuid, prompt, id: event.message.id, hash: digest });
    } else {
      this.#check(input.waiting === "result" && uuid && digest === input.answer &&
        subtype === "success" && !event.is_error && text.length <= 4096, "invalid-result");
      this.emit("result", { uuid, prompt, ok: true, subtype, hash: digest, text });
      this.#pending = undefined;
    }
  }
}
