import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { env } from "node:process";
import { canonical } from "../core/wire.js";

/** @param {string} code @returns {never} */
export function refuse(code) {
  throw Object.assign(new Error("Workspace " + code), { code });
}

/** @param {unknown} data */
export function digest(data) {
  return createHash("sha256").update(data instanceof Uint8Array ? data : canonical(data)).digest("hex");
}

/** @param {string} value */
export function oid(value) {
  if (typeof value !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value)) refuse("revision");
  return value;
}

/** @param {string} cwd @param {string[]} args @param {number[]} [accept] @param {string} [input] */
export function git(cwd, args, accept = [0], input) {
  const output = spawnSync("git", ["--no-replace-objects", "-c", "core.hooksPath=/dev/null",
    "-c", "core.fsmonitor=false", "-c", "protocol.allow=never", ...args], {
    cwd, input, timeout: 30000, maxBuffer: 16 * 1024 * 1024,
    env: { PATH: env.PATH, LC_ALL: "C", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
  });
  if (output.error || output.status === null || !accept.includes(output.status)) refuse("git");
  return { status: output.status, bytes: output.stdout,
    text: () => new TextDecoder("utf-8", { fatal: true }).decode(output.stdout).replace(/\n$/u, "") };
}

/** @param {string} directory @param {string} name */
export function revision(directory, name) {
  return oid(git(directory, ["rev-parse", "--verify", "--end-of-options", name + "^{commit}"]).text());
}

/** @param {string} repo @param {string} target */
export function branch(repo, target) {
  if (typeof target !== "string" || !target.startsWith("refs/heads/") ||
      git(repo, ["check-ref-format", target], [0, 1]).status !== 0 ||
      git(repo, ["symbolic-ref", "-q", target], [0, 1]).status === 0 ||
      git(repo, ["worktree", "list", "--porcelain", "-z"]).text().split("\0").includes("branch " + target)) {
    refuse("unsafe_target");
  }
  return revision(repo, target);
}
