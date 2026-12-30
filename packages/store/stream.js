/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { DeliveryStream, NumberedItem, StreamAuthority, StreamBinding, StreamInput, StreamItem, StreamPosition, StreamResult } from "../agentkernel/stream.js" */
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "./migration.js";
import { transaction } from "./transaction.js";

/** @type {WeakMap<Connection, Set<string>>} */
const processing = new WeakMap();

/** @param {string} code @returns {never} */
function fail(code) {
  throw Object.assign(new Error("Stream " + code), { code });
}

/** @param {object} row @param {string} fields */
function shape(row, fields) {
  const names = fields.split(" ");
  if (!row || typeof row !== "object" || Array.isArray(row) ||
      Object.keys(row).length !== names.length || !names.every(name => Object.hasOwn(row, name))) {
    throw new TypeError("Invalid delivery fields");
  }
}

/** @param {number} value @param {number} [min] */
function sequence(value, min = 1) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError("Invalid delivery position");
}

/** @param {StreamInput} input @param {StreamBinding["protocol"]} protocol */
function validate(input, protocol) {
  if (input.kind === "item") {
    shape(input, "id kind sequence value");
    if (protocol === "opaque") throw new TypeError("Expected an opaque page");
    sequence(input.sequence);
    id(input.id);
    return;
  }
  if (input.kind === "replacement") {
    shape(input, "after item kind replaces");
    if (protocol !== "sparse") throw new TypeError("Expected a sparse stream");
    shape(input.item, "id sequence value");
    sequence(input.after, 0);
    sequence(input.item.sequence, input.after + 2);
    id(input.item.id);
    if (!Array.isArray(input.replaces) || input.replaces.length !== input.item.sequence - input.after - 1 ||
        input.replaces.some((n, i) => n !== input.after + i + 1)) throw new TypeError("Incomplete replacement proof");
    return;
  }
  shape(input, "after items kind next");
  if (!Array.isArray(input.items)) throw new TypeError("Invalid page");
  if (input.kind === "cursor" && protocol === "opaque") {
    if (input.after !== null) id(input.after);
    id(input.next);
    if (input.after === input.next) throw new TypeError("Cursor did not advance");
    for (const entry of input.items) {
      shape(entry, "id value");
      id(entry.id);
    }
  } else if (input.kind === "page" && protocol === "sparse") {
    sequence(input.after, 0);
    sequence(input.next, input.after + 1);
    let last = input.after;
    for (const entry of input.items) {
      shape(entry, "id sequence value");
      id(entry.id);
      sequence(entry.sequence, last + 1);
      if (entry.sequence > input.next) throw new RangeError("Entry outside the page");
      last = entry.sequence;
    }
  } else throw new TypeError("Unexpected stream protocol");
}

/** @param {Connection} db @param {StreamBinding} binding @returns {DeliveryStream} */
export function openStream(db, binding) {
  const stream = canonical(binding);
  const identity = /** @type {StreamBinding} */ (JSON.parse(stream));
  shape(identity, "generation partition protocol recipient run scope source");
  const { scope, source, partition, run, recipient, generation, protocol } = identity;
  const owner = [scope, source, partition, run, recipient];
  for (const field of owner) id(field);
  sequence(generation);
  if (!["dense", "sparse", "opaque"].includes(protocol)) throw new TypeError("Unknown stream protocol");
  const key = canonical(owner);
  /** @type {Set<string>} */
  const active = processing.get(db) ?? new Set();
  processing.set(db, active);
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_streams (
      id TEXT PRIMARY KEY, generation INTEGER NOT NULL, protocol TEXT NOT NULL, position TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agentkernel_stream_items (
      stream TEXT NOT NULL, id TEXT NOT NULL, sequence INTEGER, entry TEXT NOT NULL,
      PRIMARY KEY(stream, id), UNIQUE(stream, sequence)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agentkernel_stream_pages (
      stream TEXT NOT NULL, position TEXT NOT NULL, page TEXT NOT NULL,
      PRIMARY KEY(stream, position)
    ) STRICT`);
  const head = db.prepare("SELECT generation, protocol, position FROM agentkernel_streams WHERE id=?");
  const save = db.prepare(`INSERT INTO agentkernel_streams VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET generation=excluded.generation, protocol=excluded.protocol,
      position=excluded.position`);
  const byId = db.prepare("SELECT entry FROM agentkernel_stream_items WHERE stream=? AND id=?");
  const byNumber = db.prepare("SELECT entry FROM agentkernel_stream_items WHERE stream=? AND sequence=?");
  const put = db.prepare("INSERT INTO agentkernel_stream_items VALUES (?, ?, ?, ?)");
  const putOpaque = db.prepare("INSERT INTO agentkernel_stream_items VALUES (?, ?, NULL, ?)");
  const page = db.prepare("SELECT page FROM agentkernel_stream_pages WHERE stream=? AND position=?");
  const putPage = db.prepare("INSERT INTO agentkernel_stream_pages VALUES (?, ?, ?)");

  /** @param {StreamAuthority} authority @returns {StreamPosition} */
  function position(authority) {
    if (authority?.authorized !== true || authority.principal !== "@host" ||
        !authority.stream || canonical(authority.stream) !== stream) fail("denied");
    const row = head.get(key);
    /** @type {StreamPosition} */
    let current = protocol === "opaque" ? null : 0;
    if (row) {
      if (typeof row.generation !== "number" || row.generation > generation) fail("stale");
      if (row.generation === generation) {
        if (row.protocol !== protocol || typeof row.position !== "string") fail("conflict");
        current = JSON.parse(row.position);
        if (protocol === "opaque") id(current);
        else if (typeof current === "number") sequence(current, 0);
        else fail("conflict");
      }
    }
    if (authority.expected !== undefined && authority.expected !== current) fail("stale");
    return current;
  }

  /** @param {StreamItem | NumberedItem} item */
  function insert(item) {
    const name = canonical(item.id);
    const encoded = canonical(item);
    const previous = byId.get(stream, name);
    if (previous) {
      if (previous.entry !== encoded) fail("conflict");
      return false;
    }
    if ("sequence" in item) {
      if (byNumber.get(stream, String(item.sequence))) fail("conflict");
      put.run(stream, name, item.sequence, encoded);
    } else putOpaque.run(stream, name, encoded);
    return true;
  }

  return {
    read(authority) {
      if (db.isTransaction) throw new Error("Read only committed watermarks");
      return position(authority);
    },
    commit(raw, authority, apply) {
      if (typeof apply !== "function" || Object.prototype.toString.call(apply) !== "[object Function]") {
        throw new TypeError("Expected a synchronous host handler");
      }
      return transaction(db, () => {
        const before = position(authority);
        if (active.has(key)) fail("conflict");
        const encoded = canonical(raw);
        const input = /** @type {StreamInput} */ (JSON.parse(encoded));
        validate(input, protocol);
        /** @type {(StreamItem | NumberedItem)[]} */
        const ready = [];
        let after = before;
        /** @param {StreamResult["outcome"]} outcome @returns {StreamResult} */
        const result = outcome => ({ outcome, position: after, applied: ready.length });
        if (input.kind === "item") {
          if (typeof before !== "number") fail("conflict");
          const { sequence: n, id: name, value } = input;
          const item = { id: name, sequence: n, value };
          if (n <= before && !byNumber.get(stream, String(n))) return result("stale");
          if (protocol === "sparse" && n > before + 1) return result("rescan");
          if (!insert(item)) return result("duplicate");
          if (n === before + 1) {
            let cursor = n;
            ready.push(item);
            while (cursor < Number.MAX_SAFE_INTEGER) {
              const buffered = byNumber.get(stream, String(cursor + 1));
              if (!buffered) break;
              if (typeof buffered.entry !== "string") fail("conflict");
              const entry = JSON.parse(buffered.entry);
              if (entry.sequence !== cursor + 1) fail("conflict");
              ready.push(entry);
              cursor++;
            }
            after = cursor;
          }
        } else {
          const proof = authority.proof;
          if (!proof) return result("rescan");
          if (canonical(proof.stream) !== stream || canonical(proof.page) !== encoded) fail("denied");
          const next = input.kind === "replacement" ? input.item.sequence : input.next;
          const previous = page.get(stream, canonical(next));
          if (previous) {
            if (previous.page !== encoded) fail("conflict");
            return result("duplicate");
          }
          if (input.after !== before) {
            return result(typeof before === "number" && Number(input.after) < before ? "stale" : "rescan");
          }
          const entries = input.kind === "replacement" ? [input.item] : input.items;
          for (const entry of entries) if (insert(entry)) ready.push(entry);
          putPage.run(stream, canonical(next), encoded);
          after = next;
        }
        active.add(key);
        try {
          for (const entry of ready) {
            if (apply(entry) !== true) fail("unconfirmed");
          }
        } finally {
          active.delete(key);
        }
        if (position(authority) !== before) fail("conflict");
        save.run(key, generation, protocol, canonical(after));
        return result(after === before ? "buffered" : "applied");
      });
    },
  };
}
