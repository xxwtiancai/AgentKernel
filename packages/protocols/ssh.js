/** @import { RemoteAuthority, RemoteOperation } from "../agentkernel/placement.js" */
/** @import { SshEndpoint, SshInboxClient, SshReply } from "../agentkernel/ssh.js" */
/** @import { RemoteInbox } from "../agentkernel/remote.js" */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { canonical } from "../core/wire.js";
import { reconcileRemote, trackRemote } from "../core/placement.js";

const limit = 1024 * 1024;

/** @param {string} code @returns {never} */
function refuse(code) {
  throw Object.assign(new Error("SSH inbox " + code), { code });
}

/** @param {Uint8Array} data */
function checksum(data) {
  if (!(data instanceof Uint8Array) || data.byteLength > limit / 2) refuse("invalid");
  return createHash("sha256").update(data).digest("hex");
}

/** @param {Uint8Array} value */
function encode(value) {
  let text = "";
  for (let i = 0; i < value.length; i += 4096) text += String.fromCharCode(...value.subarray(i, i + 4096));
  return btoa(text);
}

/** @param {string} data @param {string} digest */
function decode(data, digest) {
  if (typeof data !== "string") refuse("invalid");
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  if (encode(bytes) !== data || checksum(bytes) !== digest) refuse("invalid");
  return bytes;
}

/** @param {RemoteAuthority} auth @param {RemoteOperation} operation @param {number} generation */
function authorize(auth, operation, generation) {
  if (auth.authorized !== true || !Number.isSafeInteger(generation) || generation < 1 ||
      generation !== auth.connectionGeneration || trackRemote(auth.operation).key !== canonical(operation)) {
    refuse("denied");
  }
}

/** @param {string} packet @param {RemoteInbox} inbox @param {RemoteAuthority} authority
 * @param {(input: Uint8Array, task: string, markStarted: () => boolean) => Uint8Array | Promise<Uint8Array>} execute */
export async function serveSshRequest(packet, inbox, authority, execute) {
  if (typeof packet !== "string" || new TextEncoder().encode(packet).byteLength > limit) refuse("invalid");
  const frame = JSON.parse(packet);
  const { method, operation, generation } = frame;
  if (frame.version !== 1 || !["inspect", "submit"].includes(method) ||
      canonical(frame) !== packet.trimEnd() || Object.keys(frame).length !== (method === "submit" ? 5 : 4)) {
    refuse("invalid");
  }
  authorize(authority, operation, generation);
  if (method === "submit") {
    inbox.accept(operation, decode(frame.input, operation.inputDigest), generation);
    const claim = inbox.claim(operation, generation);
    if (claim) {
      const result = await execute(claim.input, claim.task, () => claim.started());
      checksum(result);
      claim.complete(result);
    }
  }
  const { observation, output, digest } = inbox.inspect(operation, generation);
  if (observation.connectionGeneration !== generation) refuse("stale");
  return canonical({ version: 1, observation, ...(output && { output: encode(output), digest }) });
}

/** @param {string[]} args @param {number} timeoutMs @param {string} request @returns {Promise<string | null>} */
function exchange(args, timeoutMs, request) {
  if (new TextEncoder().encode(request).byteLength > limit) refuse("invalid");
  return new Promise(resolve => {
    const child = spawn("/usr/bin/ssh", args, {
      cwd: "/", env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, shell: false, stdio: ["pipe", "pipe", "pipe"],
    });
    let text = "", size = 0, lost = false;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    function stop() {
      lost = true;
      if (child.pid) child.kill("SIGKILL");
    }
    const timer = setTimeout(stop, timeoutMs);
    child.on("error", stop);
    child.stdin.on("error", stop);
    child.stdout.on("error", stop);
    child.stderr.on("error", stop);
    child.stderr.on("data", () => {});
    child.stdout.on("data", chunk => {
      size += chunk.length;
      if (size > limit) return stop();
      try { text += decoder.decode(chunk, { stream: true }); } catch { stop(); }
    });
    child.once("close", code => {
      clearTimeout(timer);
      try { resolve(lost || code !== 0 ? null : text + decoder.decode()); } catch { resolve(null); }
    });
    child.stdin.end(request);
  });
}

/** @param {SshEndpoint} endpoint @param {() => RemoteAuthority} current @returns {SshInboxClient} */
export function connectSsh(endpoint, current) {
  const { address, port, user, identityFile, knownHostsFile, target, timeoutMs = 30000 } = endpoint;
  const ip = typeof address === "string" ? address.split(".") : [];
  if (Object.keys(endpoint).some(key =>
    !["address", "port", "user", "identityFile", "knownHostsFile", "target", "timeoutMs"].includes(key)) ||
    ip.length !== 4 || !ip.every(octet => /^(?:0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255) ||
    typeof user !== "string" || !/^[a-z_][a-z0-9_-]{0,31}$/.test(user) || user === "root" ||
    ![identityFile, knownHostsFile].every(file => typeof file === "string" && /^\/[a-zA-Z0-9_./-]+$/.test(file)) ||
    !Number.isSafeInteger(port) || port < 1 || port > 65535 ||
    !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) refuse("invalid");
  const paired = canonical(target);
  const args = ["-F", "/dev/null", "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes",
    "-oGlobalKnownHostsFile=/dev/null", "-oUpdateHostKeys=no", "-oUserKnownHostsFile=" + knownHostsFile,
    "-oIdentitiesOnly=yes", "-oIdentityAgent=none", "-oClearAllForwardings=yes", "-oForwardAgent=no",
    "-oPreferredAuthentications=publickey", "-oConnectionAttempts=1", "-oControlPath=none",
    "-i", identityFile, "-l", user, "-p", String(port), "--", address, "agentkernel-inbox-v1"];

  /** @param {"inspect" | "submit"} method @param {RemoteOperation} op @param {Uint8Array} [input]
   * @returns {Promise<SshReply>} */
  async function send(method, op, input) {
    const auth = current();
    const generation = auth.connectionGeneration;
    authorize(auth, op, generation);
    const state = trackRemote(op);
    if (canonical(state.operation.target) !== paired) refuse("denied");
    const request = { version: 1, method, generation, operation: state.operation };
    if (method === "submit" && (!input || checksum(input) !== op.inputDigest)) refuse("invalid");
    const text = await exchange(args, timeoutMs, canonical({ ...request, ...(input && { input: encode(input) }) }) + "\n");
    const live = current();
    authorize(live, state.operation, generation);
    if (!text) return { kind: "unknown" };
    const reply = JSON.parse(text);
    const { observation } = reply;
    if (reply.version !== 1 || canonical(reply) !== text.trimEnd() || !observation ||
        canonical(observation.target) !== paired) refuse("invalid");
    const decision = reconcileRemote(state, observation, live);
    if (decision.kind === "denied") refuse("denied");
    if (decision.kind !== "complete") {
      if (Object.keys(reply).length !== 2) refuse("invalid");
      return { kind: "observed", observation };
    }
    if (Object.keys(reply).length !== 4) refuse("invalid");
    return { kind: "observed", observation, output: decode(reply.output, reply.digest), digest: reply.digest };
  }

  return { submit: (op, input) => send("submit", op, input), inspect: op => send("inspect", op) };
}
