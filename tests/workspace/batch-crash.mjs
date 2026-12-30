import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { openPublicationBatch, openWorkspaces } from "agentkernel-scheduler/workspace";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const { plan, file, options, grant, before, repository } = JSON.parse(readFileSync(0, "utf8"));
const db = new DatabaseSync(file);
db.exec("PRAGMA synchronous=FULL");
const spaces = openWorkspaces(options);
const batch = openPublicationBatch(db, plan, {
  current: () => ({ owner: plan.owner, task: plan.task, authorized: true, permissions: ["read", "publish"] }),
  approval: () => grant,
  workspace: () => ({
    ...spaces,
    apply(...args) {
      if (before) process.kill(process.pid, "SIGKILL");
      const receipt = spaces.apply(...args);
      assert.equal(spaces.published(...args).revision, receipt.revision);
      process.kill(process.pid, "SIGKILL");
      throw new Error("Expected interruption");
    },
  }),
});
batch.publish([repository]);
throw new Error("No publication");
