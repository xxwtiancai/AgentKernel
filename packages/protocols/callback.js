/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { CallbackBinding, CallbackOptions, CallbackClient, CallbackReceiver, CallbackAction, CallbackRef, CallbackMessage, CallbackReceipt } from "../agentkernel/callback.js" */
import { createHash } from "node:crypto";
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { transaction } from "../store/transaction.js";
import { checkJournal } from "../store/migration.js";

const limit = 1024 * 1024;

/** @param {string} code @returns {never} */
function refuse(code) {
  throw Object.assign(new Error("Callback " + code), { code });
}

/** @param {unknown} value */
function encode(value) {
  const text = canonical(value);
  if (new TextEncoder().encode(text).length > limit) refuse("oversized");
  return text;
}

/** @param {unknown} value */
function hash(value) {
  return createHash("sha256").update(encode(value)).digest("hex");
}

/** @param {unknown} value @param {string[]} names @returns {asserts value is Record<string, unknown>} */
function fields(value, names) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== names.length ||
      !names.every(name => Object.hasOwn(value, name))) refuse("invalid");
}

/** @param {CallbackBinding} value */
function binding(value) {
  const { scope, principal, endpoint, instance, generation } = value;
  for (const name of [scope, principal, endpoint, instance]) id(name);
  if (!Number.isSafeInteger(generation) || generation < 1) refuse("invalid");
  return { scope, principal, endpoint, instance, generation };
}

/** @param {CallbackRef} value */
function reference({ requestId, contextId, executionId, messageId }) {
  for (const key of [requestId, contextId, executionId, messageId]) id(key);
  return { requestId, contextId, executionId, messageId };
}

/** @param {Connection} db @param {CallbackBinding} target @param {"sender" | "receiver"} side */
function journal(db, target, side) {
  const owner = canonical([side, target.scope, target.principal]);
  const route = canonical([owner, target.endpoint]);
  const assigned = canonical(target);
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_callback_heads (
    route TEXT PRIMARY KEY, generation INTEGER NOT NULL, binding TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_callbacks (
    request TEXT PRIMARY KEY, message TEXT UNIQUE NOT NULL, binding TEXT NOT NULL, receipt TEXT NOT NULL
  ) STRICT`);
  const head = db.prepare("SELECT binding FROM agentkernel_callback_heads WHERE route=?");
  const get = db.prepare("SELECT * FROM agentkernel_callbacks WHERE request=? OR message=?");
  const insert = db.prepare("INSERT INTO agentkernel_callbacks VALUES (?,?,?,?)");
  const finish = db.prepare("UPDATE agentkernel_callbacks SET receipt=? WHERE request=? AND binding=?");

  function check() {
    if (head.get(route)?.binding !== assigned) refuse("stale");
  }
  transaction(db, () => {
    db.prepare(`INSERT INTO agentkernel_callback_heads VALUES (?,?,?)
      ON CONFLICT(route) DO UPDATE SET generation=excluded.generation,binding=excluded.binding
      WHERE generation<excluded.generation`).run(route, target.generation, assigned);
    check();
  });

  /** @param {string} requestId @param {CallbackRef} [ref] @param {string} [digest]
   * @returns {CallbackReceipt | undefined} */
  function read(requestId, ref, digest) {
    check();
    id(requestId);
    const request = canonical([owner, requestId]);
    const message = ref ? canonical([owner, ref.executionId, ref.messageId]) : "";
    const row = get.get(request, message);
    if (!row) return;
    if (row.binding !== assigned) refuse("stale");
    if (typeof row.receipt !== "string") refuse("invalid");
    /** @type {CallbackReceipt} */
    const receipt = JSON.parse(row.receipt);
    if (receipt.version !== 1 || canonical(receipt.binding) !== assigned ||
        !["accepted", "unknown"].includes(receipt.kind)) refuse("invalid");
    if (row.request !== request || receipt.requestId !== requestId ||
        (ref && (canonical(reference(receipt)) !== canonical(ref) || receipt.digest !== digest))) refuse("conflict");
    return receipt;
  }

  /** @param {CallbackReceipt} receipt */
  function save(receipt) {
    const request = canonical([owner, receipt.requestId]);
    const previous = read(receipt.requestId, reference(receipt), receipt.digest);
    const encoded = encode(receipt);
    if (!previous) insert.run(request, canonical([owner, receipt.executionId, receipt.messageId]), assigned, encoded);
    else if (previous.kind === "unknown") finish.run(encoded, request, assigned);
    else if (canonical(previous) !== encoded) refuse("conflict");
    return receipt;
  }
  return { read, save, check };
}

/** @param {Connection} db @param {CallbackBinding} options @param {(message: CallbackMessage) => unknown} apply
 * @returns {CallbackReceiver} */
export function openCallbackReceiver(db, options, apply) {
  const target = binding(options);
  const log = journal(db, target, "receiver");
  return {
    handle(data, authority) {
      if (db.isTransaction) refuse("uncommitted");
      const frame = JSON.parse(encode(data));
      if (authority?.authorized !== true || authority.action !== frame?.kind ||
          canonical(binding(authority)) !== canonical(target)) refuse("denied");
      return transaction(db, () => {
        log.check();
        if (authority.action === "discover") {
          fields(frame, ["kind", "versions"]);
          if (!Array.isArray(frame.versions) || !frame.versions.includes(1)) refuse("unsupported");
          return { kind: "ready", version: 1, binding: { ...target } };
        }
        const deliver = authority.action === "deliver";
        if (!deliver && authority.action !== "query") refuse("unsupported");
        if (frame.version !== 1) refuse("unsupported");
        const header = ["kind", "version", "binding", "ref", "digest"];
        fields(frame, deliver ? [...header, "payload"] : header);
        if (canonical(frame.binding) !== canonical(target)) refuse("stale");
        const ref = reference(authority.ref);
        if (canonical(frame.ref) !== canonical(ref)) refuse("denied");
        const digest = frame.digest;
        if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest) ||
            (deliver && hash(frame.payload) !== digest)) refuse("invalid");
        const prior = log.read(ref.requestId, ref, digest);
        if (prior) return prior;
        if (!deliver) return { ...ref, version: 1, binding: { ...target }, digest, kind: "unknown" };
        const result = transaction(db, () => apply({ ...ref, payload: frame.payload }));
        return log.save({ ...ref, version: 1, binding: { ...target }, digest, kind: "accepted", result });
      });
    },
  };
}

/** @param {Response} response @returns {Promise<unknown>} */
async function decode(response) {
  if (response.status !== 200 || response.headers.get("content-type")?.split(";")[0].trim() !== "application/json" ||
      !response.body) {
    await response.body?.cancel();
    refuse(response.status === 409 ? "conflict" : "response");
  }
  const reader = response.body.getReader();
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let text = "", size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.byteLength) > limit) {
      await reader.cancel();
      refuse("oversized");
    }
    text += utf8.decode(value, { stream: true });
  }
  return JSON.parse(text + utf8.decode());
}

/** @param {Connection} db @param {CallbackOptions} options @returns {CallbackClient} */
export function openCallbacks(db, options) {
  const target = binding(options);
  const { access, timeoutMs = 30000 } = options;
  const url = new URL(target.endpoint);
  if (url.username || url.password || url.hash || url.search || (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname)))) refuse("endpoint");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) refuse("invalid");
  const log = journal(db, target, "sender");

  /** @param {CallbackAction} action @param {CallbackRef} [ref] */
  function permit(action, ref) {
    log.check();
    const evidence = access({ ...target, action, ...(ref && { ref: reference(ref) }) });
    if (evidence?.authorized !== true) refuse("denied");
    return evidence.authorization;
  }

  /** @param {CallbackAction} action @param {string} body @param {CallbackRef} [ref] */
  async function exchange(action, body, ref) {
    if (db.isTransaction) refuse("uncommitted");
    const authorization = permit(action, ref);
    const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
    if (authorization) headers.set("Authorization", authorization);
    const response = await fetch(url, {
      method: "POST", body, headers, signal: AbortSignal.timeout(timeoutMs), redirect: "error",
    });
    const value = await decode(response);
    permit(action, ref);
    return value;
  }

  /** @type {CallbackClient["discover"]} */
  async function discover() {
    const ready = await exchange("discover", canonical({ kind: "discover", versions: [1] }));
    fields(ready, ["kind", "version", "binding"]);
    if (ready.kind !== "ready" || ready.version !== 1) refuse("unsupported");
    if (canonical(ready.binding) !== canonical(target)) refuse("stale");
    return { version: 1 };
  }

  /** @param {string} requestId @returns {CallbackReceipt} */
  function read(requestId) {
    return transaction(db, () => {
      const receipt = log.read(requestId);
      if (!receipt) refuse("missing");
      permit("query", receipt);
      return receipt;
    });
  }

  /** @param {"deliver" | "query"} action @param {CallbackRef} ref @param {string} digest @param {string} body
   * @returns {Promise<CallbackReceipt>} */
  async function request(action, ref, digest, body) {
    /** @type {unknown} */
    let response;
    try {
      response = await exchange(action, body, ref);
    } catch (error) {
      if (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
        return read(ref.requestId);
      }
      throw error;
    }
    const base = ["requestId", "contextId", "executionId", "messageId", "version", "kind", "digest", "binding"];
    const accepted = response !== null && typeof response === "object" &&
      Object.hasOwn(response, "kind") && Reflect.get(response, "kind") === "accepted";
    fields(response, accepted ? [...base, "result"] : base);
    if (canonical(response.binding) !== canonical(target)) refuse("stale");
    if (response.version !== 1 || response.digest !== digest || response.requestId !== ref.requestId ||
        response.contextId !== ref.contextId || response.executionId !== ref.executionId ||
        response.messageId !== ref.messageId) refuse("conflict");
    if (response.kind === "unknown" && action === "query") return read(ref.requestId);
    if (response.kind !== "accepted") refuse("invalid");
    return transaction(db, () => log.save({ ...ref, version: 1, binding: { ...target },
      kind: "accepted", digest, result: response.result }));
  }
  return {
    discover, read,
    async deliver(input) {
      const message = JSON.parse(encode(input));
      const ref = reference(message);
      fields(message, ["requestId", "contextId", "executionId", "messageId", "payload"]);
      const digest = hash(message.payload);
      const body = encode({ kind: "deliver", version: 1, binding: target, ref, digest, payload: message.payload });
      permit("deliver", ref);
      const previous = log.read(ref.requestId, ref, digest);
      if (previous) return previous;
      await discover();
      const duplicate = transaction(db, () => {
        permit("deliver", ref);
        const prior = log.read(ref.requestId, ref, digest);
        if (prior) return prior;
        log.save({ ...ref, binding: { ...target }, kind: "unknown", digest, version: 1 });
      });
      return duplicate ?? request("deliver", ref, digest, body);
    },
    async query(requestId) {
      const receipt = read(requestId);
      const ref = reference(receipt);
      await discover();
      const { digest } = receipt;
      return request("query", ref, digest, encode({ kind: "query", version: 1, binding: target, ref, digest }));
    },
  };
}
