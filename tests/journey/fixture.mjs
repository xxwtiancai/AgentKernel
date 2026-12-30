import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

export const scope = "delivery-ci";
export const target = "refs/heads/delivery";
export const actor = (principal, instance = principal) =>
  ({ principal, instance, generation: 1, authorized: true });

export function git(cwd, ...args) {
  return gitOutput(cwd, ...args).trim();
}

export function gitOutput(cwd, ...args) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  return execFileSync("git", ["-c", "protocol.allow=never", "-c", "core.hooksPath=/dev/null", ...args], {
    cwd, encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });
}
