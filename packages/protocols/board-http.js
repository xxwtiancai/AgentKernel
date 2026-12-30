/** @import { BoardActor, BoardWrite } from "../agentkernel/board.js" */
/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { BoardClient, BoardClientOptions, BoardHttpOperation, BoardHttpOptions } from "../agentkernel/board-http.js" */
import { canonical } from "../core/wire.js";
import { id } from "../core/graph.js";
import { openBoardDriver } from "../store/board.js";
import { transaction } from "../store/transaction.js";

const root = "/v1/board/";
const limit = 1024 * 1024;
const headers = { "content-type": "application/json", "cache-control": "no-store" };
const status = new Map([
  ["unauthenticated", 401], ["denied", 403], ["missing", 404], ["method", 405],
  ["invalid", 400], ["conflict", 409], ["unsettled", 409], ["stale", 409], ["refused", 409],
  ["oversize", 413], ["media", 415], ["unavailable", 503],
]);
const fields = {
  apply: ["item", "event"], read: ["item"], claim: ["item", "key"],
  finish: ["item", "run"], publish: ["item", "write"], receipt: ["item", "id"],
};

/** @param {string} code @returns {never} */
function refuse(code) {
  throw Object.assign(new Error("Board HTTP " + code), { code });
}

/** @param {Response | Request} message */
async function decode(message) {
  if (message.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") refuse("media");
  if (Number(message.headers.get("content-length")) > limit) refuse("oversize");
  if (!message.body) refuse("invalid");
  const reader = message.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) refuse("oversize");
      text += decoder.decode(value, { stream: true });
    }
    const result = JSON.parse(text + decoder.decode());
    if (!result || typeof result !== "object" || Array.isArray(result)) refuse("invalid");
    return result;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** @param {Connection} db @param {BoardHttpOptions} options */
export function createBoardHandler(db, options) {
  const { scope, source, authorize, onClaim, onPublish } = options;
  if (typeof authorize !== "function" ||
      [authorize, onClaim, onPublish].some(fn => fn !== undefined &&
        (typeof fn !== "function" || Object.prototype.toString.call(fn) !== "[object Function]"))) {
    throw new TypeError("The board requires synchronous host callbacks");
  }
  const { board, flows, bump, guarded } = openBoardDriver(db, scope, source, options);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_board_http (
    key TEXT PRIMARY KEY, actor TEXT NOT NULL, data TEXT NOT NULL, publication TEXT UNIQUE
  ) STRICT`);
  const lookup = db.prepare("SELECT actor,data FROM agentkernel_board_http WHERE key=?");
  const insertClaim = db.prepare("INSERT INTO agentkernel_board_http(key,actor,data) VALUES(?,?,?)");
  const insertReceipt = db.prepare("INSERT INTO agentkernel_board_http VALUES(?,?,?,?)");
  const published = db.prepare("SELECT data FROM agentkernel_board_http WHERE publication=?");

  /** @param {string} item @param {"claim" | "publish"} operation @param {string} key */
  function identifier(item, operation, key) {
    id(key);
    return canonical([scope, source, item, operation, key]);
  }

  /** @param {string} key @param {string} actor */
  function previous(key, actor) {
    const row = lookup.get(key);
    if (!row) return;
    if (row.actor !== actor) refuse("denied");
    return JSON.parse(String(row.data));
  }

  /** @param {BoardHttpOperation} operation @param {string} item @param {string} authorization @param {string} [expected] */
  function resolveActor(operation, item, authorization, expected) {
    const actor = authorize({ authorization, operation, item });
    if (!actor || actor.authorized !== true || actor.source !== source || actor.scope !== scope ||
        !Array.isArray(actor.permissions) || !Number.isSafeInteger(actor.generation) || actor.generation < 1) refuse("denied");
    id(actor.principal);
    id(actor.instance);
    const binding = canonical([actor.principal, actor.instance, actor.generation]);
    if (expected !== undefined && expected !== binding ||
        operation === "claim" && !actor.permissions.includes("claim") ||
        (operation === "publish" || operation === "receipt") && !actor.permissions.includes("write")) refuse("denied");
    flows.watermark();
    return { actor, binding };
  }

  /** @param {BoardWrite} write @param {BoardActor} actor @param {string} binding @param {string} authorization */
  function publish(write, actor, binding, authorization) {
    const { item } = write;
    const key = identifier(item, "publish", write.id);
    const payload = canonical(write);
    const receipt = previous(key, binding);
    if (receipt) {
      if (canonical(receipt.write) !== payload) refuse("conflict");
      return receipt;
    }
    const pending = board.outstanding(item, actor);
    if (!pending) refuse("stale");
    if (canonical(pending) !== payload) refuse("conflict");

    // Roll back an obsolete acknowledgement before recording a verified non-write.
    const rejected = new Error("Obsolete status");
    try {
      transaction(db, () => {
        if (board.record(write, "accepted", actor) !== "accepted") throw rejected;
      });
    } catch (error) {
      if (error !== rejected) throw error;
      board.record(write, "not-sent", actor);
      return null;
    }
    if (onPublish) {
      if (onPublish(structuredClone(write), actor) !== true) refuse("refused");
      resolveActor("publish", item, authorization, binding);
    }
    const response = { kind: "accepted", write };
    insertReceipt.run(key, binding, canonical(response), canonical([scope, source, item, write.run]));
    return response;
  }

  /** @param {BoardHttpOperation} operation @param {any} input @param {string} authorization */
  function handle(operation, input, authorization) {
    const { item } = input;
    const { actor, binding } = resolveActor(operation, item, authorization);
    switch (operation) {
      case "apply":
        if (input.event?.item !== item) refuse("invalid");
        return board.apply(input.event, actor);
      case "read": {
        const card = board.read(item, actor);
        if (card.column !== "done" || !card.completed) return card;
        const row = published.get(canonical([scope, source, item, card.completed.id]));
        if (!row) return card;
        const { run, revision, head, kind, through } = JSON.parse(String(row.data)).write;
        return { ...card, publication: { run, revision, head, kind, through } };
      }
      case "claim": {
        const key = identifier(item, "claim", input.key);
        const prior = previous(key, binding);
        if (prior !== undefined) return prior;
        const run = board.claim(item, actor) ?? null;
        if (run && onClaim) {
          if (onClaim(structuredClone(run), flows.read(run.id), actor) !== true) refuse("refused");
          resolveActor("claim", item, authorization, binding);
        }
        if (!run) bump();
        insertClaim.run(key, binding, canonical(run));
        return run;
      }
      case "finish":
        id(input.run);
        return board.finish(item, input.run, actor);
      case "publish":
        if (input.write?.item !== item || input.write.scope !== scope || input.write.source !== source) refuse("invalid");
        return publish(input.write, actor, binding, authorization);
      case "receipt":
        return previous(identifier(item, "publish", input.id), binding) ?? null;
    }
  }

  /** @param {Request} request */
  return async request => {
    try {
      const { pathname, search } = new URL(request.url);
      const name = pathname.slice(root.length);
      if (!pathname.startsWith(root) || search || !Object.hasOwn(fields, name)) refuse("missing");
      if (request.method !== "POST") refuse("method");
      const credentials = request.headers.get("authorization");
      if (!credentials?.trim()) refuse("unauthenticated");
      const operation = /** @type {BoardHttpOperation} */ (name);
      const input = await decode(request);
      id(input.item);
      if (Object.keys(input).length !== fields[operation].length ||
          fields[operation].some(key => !Object.hasOwn(input, key))) refuse("invalid");
      if (db.isTransaction) refuse("unavailable");
      const result = guarded(() => handle(operation, input, credentials));
      if (operation === "publish" && result === null) refuse("stale");
      return new Response(canonical({ version: 1, operation, result }), { headers });
    } catch (error) {
      const code = error instanceof TypeError || error instanceof RangeError || error instanceof SyntaxError ? "invalid" :
        error instanceof Error && "code" in error && typeof error.code === "string" && status.has(error.code)
          ? error.code : "unavailable";
      return new Response(canonical({ version: 1, error: code }), { status: status.get(code), headers });
    }
  };
}

/** @param {BoardClientOptions} options @returns {BoardClient} */
export function openBoardClient({ endpoint, authorization, timeoutMs = 30000 }) {
  const url = new URL(endpoint);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname))) {
    refuse("endpoint");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) refuse("timeout");

  /** @param {BoardHttpOperation} operation @param {{ item: string } & Record<string, unknown>} input */
  async function call(operation, input) {
    id(input.item);
    const credentials = authorization({ operation, item: input.item });
    if (typeof credentials !== "string" || !credentials.trim()) refuse("denied");
    const body = canonical(input);
    if (new TextEncoder().encode(body).length > limit) refuse("oversize");
    let response, value;
    try {
      response = await fetch(new URL(root + operation, url), {
        method: "POST", body, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
        headers: { ...headers, authorization: credentials },
      });
      value = await decode(response);
    } catch {
      refuse("unavailable");
    }
    if (value.version !== 1) refuse("unavailable");
    if (!response.ok) {
      if (status.get(value.error) !== response.status) refuse("unavailable");
      refuse(value.error);
    }
    if (response.status !== 200 || value.operation !== operation || !Object.hasOwn(value, "result")) refuse("unavailable");
    return value.result;
  }

  /** @param {any} result @param {string} item @param {string} key */
  function receipt(result, item, key) {
    if (result?.kind !== "accepted" || result.write?.id !== key || result.write.item !== item) refuse("unavailable");
    return result;
  }
  return {
    apply: event => call("apply", { item: event.item, event }),
    read: item => call("read", { item }),
    claim: (item, key) => call("claim", { item, key }),
    finish: (item, run) => call("finish", { item, run }),
    async publish(write) {
      try {
        const result = receipt(await call("publish", { item: write.item, write }), write.item, write.id);
        if (canonical(result.write) !== canonical(write)) refuse("unavailable");
        return result;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "unavailable") {
          return { kind: "unknown", item: write.item, id: write.id };
        }
        throw error;
      }
    },
    async receipt(item, key) {
      id(key);
      const result = await call("receipt", { item, id: key });
      return result === null ? null : receipt(result, item, key);
    },
  };
}
