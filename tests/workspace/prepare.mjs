import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { openWorkspaces } from "agentkernel-scheduler/workspace";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , repository, root, base, log, action] = process.argv;
const manager = openWorkspaces({ repository, root });
const initialize = item => {
  appendFileSync(log, JSON.stringify(item) + "\n", { flush: true });
  if (action === "crash") process.kill(process.pid, "SIGKILL");
};
const result = manager.prepare("editor", { id: "parallel", base }, initialize);
manager.close();
process.send?.(result);
