/** @import { MaildirMessage, MaildirScan } from "../agentkernel/maildir.js" */
import { Buffer, isUtf8 } from "node:buffer";
import { constants, linkSync, lstatSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { getuid } from "node:process";
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";

const limit = 1024 * 1024;
const suffix = Buffer.from(".json");
const staging = constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_SYNC;
const reading = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** @param {string} code @returns {never} */
function fail(code) {
  throw Object.assign(new Error("Maildir " + code), { code });
}

/** @param {unknown} value */
function token(value) {
  return typeof value === "string" && /^[\w-]{1,64}$/u.test(value);
}

/** @param {Uint8Array} bytes @param {string} from @param {string} to @returns {MaildirMessage | undefined} */
function parse(bytes, from, to) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const row = JSON.parse(text);
    if (row?.from !== from || row.to !== to || !token(row.id)) return;
    const legacy = !Object.hasOwn(row, "version");
    if (!legacy && row.version !== 1) return;
    const { replyTo } = row;
    if (replyTo !== undefined && !token(replyTo)) return;
    const body = legacy ? row.text : row.body;
    id(body);
    canonical(body);
    // Both accepted formats are flat. Reject duplicate names before trusting the decoded route.
    const fields = (legacy ? 4 : 5) + Number(replyTo !== undefined);
    const shape = text.replace(/"(?:[^"\\]|\\.)*"/gu, "");
    if (Object.keys(row).length !== fields || shape.split(":").length !== fields + 1) return;
    // The sole non-string field is the version. JSON.parse can round a different token to 1.
    if (!legacy && shape.replace(/[{}:,\s]/gu, "") !== "1") return;
    return Object.freeze({ id: row.id, from, to, body, ...(replyTo !== undefined && { replyTo }) });
  } catch {
    return;
  }
}

/** @param {string | Uint8Array} path @param {"file" | "directory" | "root"} kind */
function inspect(path, kind = "file") {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat) return;
  if ((kind === "file" ? !stat.isFile() : !stat.isDirectory()) ||
      Number(stat.uid) !== getuid() || (Number(stat.mode) & (kind === "root" ? 0o077 : 0o022)) ||
      (typeof path === "string" && realpathSync(path) !== path)) fail("unsafe");
  return { key: [stat.dev, stat.ino, stat.birthtimeNs].join("-"), size: Number(stat.size), links: stat.nlink };
}

/** @param {string | Uint8Array} path */
function read(path) {
  return readFileSync(path, { flag: reading });
}

/** @param {string | Uint8Array} source @param {string | Uint8Array} destination */
function link(source, destination) {
  try {
    linkSync(source, destination);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return false;
    throw error;
  }
}

/** @param {string} path @param {string} data @returns {"duplicate" | "quarantined" | "pending"} */
function compare(path, data) {
  const state = inspect(path);
  if (state) {
    if (state.links !== 1n) fail("unsafe");
    const expected = new TextEncoder().encode(data);
    if (state.size !== expected.length) return "quarantined";
    const actual = read(path);
    return expected.every((byte, i) => byte === actual[i]) ? "duplicate" : "quarantined";
  }
  return "pending";
}

/** @param {string} queue @param {string} inbox @param {MaildirMessage} message
 * @returns {"appended" | "duplicate" | "quarantined"} */
function deliver(queue, inbox, message) {
  const output = join(inbox, message.id + ".json");
  const part = join(queue, "." + message.id + ".delivery");
  const leftover = inspect(part);
  if (leftover) {
    if (leftover.links !== 1n && (leftover.links !== 2n || inspect(output)?.key !== leftover.key)) fail("unsafe");
    unlinkSync(part);
  }
  const data = JSON.stringify(message) + "\n";
  const previous = compare(output, data);
  if (previous !== "pending") return previous;
  writeFileSync(part, data, { mode: 0o600, flag: staging });
  try {
    if (link(part, output)) return "appended";
  } finally {
    unlinkSync(part);
  }
  const other = compare(output, data);
  if (other === "pending") fail("stale");
  return other;
}

/** @param {string} root @param {string} from @param {string} to
 * @param {(message: MaildirMessage) => void} [onAppend] @returns {MaildirScan} */
export function scanMaildir(root, from, to, onAppend) {
  if (!token(from) || !token(to) || typeof root !== "string" || !root.trim() || root.split("/").includes("..") ||
      onAppend !== undefined && Object.prototype.toString.call(onAppend) !== "[object Function]") fail("invalid");
  const base = resolve(root);
  const queue = join(base, "queue", from, to);
  const damaged = join(base, "quarantine", from, to);
  const inbox = join(base, "inbox", to, from);
  const bindings = [inspect(base, "root")?.key, inspect(queue, "directory")?.key,
    inspect(damaged, "directory")?.key, inspect(inbox, "directory")?.key];
  if (!bindings[0] || !bindings[1] || !bindings[2]) fail("missing");
  function verify() {
    if (inspect(base, "root")?.key !== bindings[0] || inspect(queue, "directory")?.key !== bindings[1] ||
        inspect(damaged, "directory")?.key !== bindings[2] || inspect(inbox, "directory")?.key !== bindings[3]) {
      fail("stale");
    }
  }

  const counts = { appended: 0, duplicate: 0, quarantined: 0, pending: 0 };
  // Each raw leaf comes from this verified directory. Decoding it could alias another file.
  const queuePrefix = Buffer.from(queue + "/");
  const damagedPrefix = Buffer.from(damaged + "/");
  const entries = readdirSync(queue, { encoding: "buffer", withFileTypes: true });
  for (const entry of entries.sort((a, b) => Buffer.compare(a.name, b.name))) {
    const { name } = entry;
    if (entry.isDirectory() || Buffer.compare(name.subarray(-suffix.length), suffix) !== 0) continue;
    verify();
    const file = Buffer.concat([queuePrefix, name]);
    const source = inspect(file);
    if (!source) fail("stale");
    const destinations = [Buffer.concat([damagedPrefix, name]), join(damaged, source.key + ".rejected")];
    if (source.links === 2n && destinations.some(dest => inspect(dest)?.key === source.key)) {
      // A previous quarantine committed its link before losing the queue acknowledgement.
      unlinkSync(file);
      counts.quarantined++;
      continue;
    }
    if (source.links !== 1n) fail("unsafe");
    const bytes = isUtf8(name) && source.size <= limit ? read(file) : undefined;
    const message = bytes && parse(bytes, from, to);
    const result = !message ? "quarantined" : bindings[3] ? deliver(queue, inbox, message) : "pending";
    counts[result]++;
    if (result === "pending") continue;
    if (result === "quarantined" && !destinations.some(dest => link(file, dest))) fail("conflict");
    if (result === "appended" && message && onAppend) {
      const observed = /** @type {unknown} */ (onAppend(message));
      if (observed && typeof observed === "object" && "then" in observed) {
        if (observed instanceof Promise) observed.catch(() => {});
        fail("invalid");
      }
      verify();
      if (compare(join(inbox, message.id + ".json"), JSON.stringify(message) + "\n") !== "duplicate") fail("stale");
    }
    const current = inspect(file);
    if (current?.key !== source.key || current.size !== source.size) fail("stale");
    if (result === "appended" && onAppend && bytes) {
      const after = read(file);
      if (!bytes.every((value, index) => value === after[index])) fail("stale");
    }
    unlinkSync(file);
  }
  return counts;
}
