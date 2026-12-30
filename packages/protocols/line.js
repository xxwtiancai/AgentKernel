/** @import { LineProcess } from "../agentkernel/line.js" */
/** @import { DomainEvent, Facts } from "../agentkernel/domain.js" */
import { DatabaseSync } from "node:sqlite";
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { openStore, transaction } from "../store/sqlite.js";

const arity = new Map([
  ["read", 4], ["submit", 5], ["claim", 5], ["ask", 8], ["reply", 6], ["commit", 7], ["fail", 7],
]);

/** @param {string} value */
function identifier(value) {
  id(value);
  if (value.length > 256) throw new TypeError("Oversized identifier");
}

/** @param {string} file @param {string} scope @param {string} role */
function connect(file, scope, role) {
  const db = new DatabaseSync(file);
  /** @type {ReturnType<typeof openStore>} */
  let store;
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    store = openStore(db, scope);
  } catch (error) {
    db.close();
    throw error;
  }
  const caps = { routes: [], lookup: false, dedup: false, cancel: false };
  /** @param {string} principal @returns {Facts} */
  function facts(principal) {
    return { mode: "L3", principal, namespace: "line", generation: 1, authorized: true,
      instance: principal, nowMs: Date.now(), policy: "local", capacity: 1, targets: {
        owner: { state: "idle", instance: "owner", caps },
        worker: { state: "idle", instance: "worker", caps },
      } };
  }

  /** @param {string} actor @param {string} request @param {DomainEvent["fact"]} fact */
  function apply(actor, request, fact) {
    return store.apply({ schema: 2, actor, scope, id: request, fact }, facts(actor)).outcome;
  }

  /** @param {string[]} parts */
  function handle([op, request, task, a, b, c, d]) {
    const { graph } = store.read();
    const job = graph.tasks.find(row => row.id === task);
    const action = graph.pending.find(row => "task" in row.intent && row.intent.task === task);
    const turn = action?.intent;
    const worker = role === "worker";
    if (op === "read") {
      if (!job) return ["missing"];
      if (worker && turn && action && "task" in turn) {
        if (action.state === "ready") return ["ready", action.id];
        return [action.state, turn.attempt, turn.grant];
      }
      if (job.status === "waiting") {
        const wait = job.waitsFor[0];
        const question = graph.mail.find(m => m.id === wait.id);
        if (!question || question.kind !== "question") throw new Error("Missing question");
        return ["waiting", question.id, question.body];
      }
      if (job.result !== undefined) return [job.status, job.result];
      return [job.status === "ready" ? "queued" : job.status];
    }
    if (op === "claim") {
      if (!job || !turn || !("task" in turn) || action?.id !== a) return ["stale"];
      const answer = turn.messageIds.length ? graph.mail.find(m => m.id === turn.messageIds[0]) : undefined;
      if (turn.kind === "resume" && answer?.kind !== "answer") throw new Error("Missing answer");
      if (!store.claim(a, facts("@host"))) return ["stale"];
      return [turn.kind, turn.attempt, turn.grant, job.input,
        ...(answer?.kind === "answer" ? [answer.replyTo, answer.body] : [])];
    }

    /** @returns {DomainEvent["fact"]} */
    function command() {
      if (op === "submit") return { kind: "submit", task, lane: "owner", to: "worker", input: a, after: [] };
      if (op === "reply") {
        if (!job?.current) throw new Error("Unknown request");
        return { kind: "post", mail: { kind: "answer", id: canonical(["answer", request]),
          from: "owner", to: "worker", task, attempt: job.current, replyTo: a, body: b } };
      }
      if (!graph.attempts.some(row => row.task === task && row.id === a)) throw new Error("Unknown turn");
      if (op === "ask") return { kind: "park", attempt: a, grant: b,
        open: [{ kind: "question", id: c, to: "owner", body: d }], waitFor: [{ kind: "question", id: c }] };
      if (op === "commit" || op === "fail") return { kind: "report", attempt: a, grant: b,
        outcome: op === "commit" ? "succeeded" : "failed", result: c };
      throw new Error("Unknown command");
    }

    return transaction(db, () => {
      const fact = command();
      const status = apply(role, request, fact);
      if (status === "applied") {
        if (fact.kind === "report" && apply("@host", canonical(["release", request]),
          { kind: "release", grant: fact.grant }) !== "applied") throw new Error("Unreleased turn");
        if (apply("@host", canonical(["tick", role, request]), { kind: "tick" }) !== "applied") {
          throw new Error("Uncommitted selection");
        }
      }
      return [status];
    });
  }
  return { handle, close() { store.close(); db.close(); } };
}

/** @param {LineProcess} io */
export async function runLines(io) {
  const [, file, name, role] = io.argv;
  id(file);
  identifier(name);
  if (io.argv.length !== 4 || !["owner", "worker"].includes(role) || file === ":memory:") {
    throw new TypeError("Expected database path, scope and local role");
  }
  const scope = canonical(["line", name]);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let negotiated = false;
  /** @type {ReturnType<typeof connect> | undefined} */
  let channel;

  /** @param {Uint8Array} frame */
  function processFrame(frame) {
    let request = "";
    try {
      const raw = decoder.decode(frame);
      const value = JSON.parse(raw);
      if (!Array.isArray(value) || !/^[ \t]*\[[ \t]*2[ \t]*,/.test(raw)) {
        negotiated = false;
        return [2, "error", "", "version"];
      }
      if (value[1] === "hello") {
        negotiated = value.length === 2;
        return negotiated ? [2, "ready"] : [2, "error", "", "version"];
      }
      if (!negotiated) return [2, "error", "", "negotiate"];
      const parts = value.slice(1);
      if (!parts.every(v => typeof v === "string")) throw new TypeError("Expected strings");
      canonical(parts);
      const [op, key, task, a, , c] = parts;
      identifier(key);
      request = key;
      identifier(task);
      if (arity.get(op) !== value.length) throw new TypeError("Invalid command");
      if (op === "ask" || op === "reply") identifier(op === "ask" ? c : a);
      if (op !== "read" && (role === "owner") !== (op === "submit" || op === "reply")) {
        return [2, "error", request, "denied"];
      }
      channel ??= connect(file, scope, role);
      const [status, ...fields] = channel.handle(parts);
      return [2, status, request, task, ...fields];
    } catch (error) {
      return [2, "error", request, error instanceof TypeError || error instanceof SyntaxError ? "invalid" : "rejected"];
    }
  }

  /** @param {(string | number)[]} reply @returns {Promise<void>} */
  function send(reply) {
    return new Promise((resolve, reject) => {
      io.stdout.write(canonical(reply) + "\n", error => error ? reject(error) : resolve());
    });
  }
  const line = new Uint8Array(65536);
  let length = 0;
  try {
    for await (const bytes of io.stdin) {
      for (const byte of bytes) {
        if (byte !== 10) {
          if (length <= line.length) line[length++] = byte;
          continue;
        }
        await send(length > line.length ? [2, "error", "", "oversized"] : processFrame(line.subarray(0, length)));
        length = 0;
      }
    }
    if (length) await send([2, "error", "", "truncated"]);
  } finally {
    channel?.close();
  }
}
