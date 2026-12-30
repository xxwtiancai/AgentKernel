import assert from "node:assert/strict";
import { scanMaildir } from "agentkernel-scheduler/maildir";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , root, from, to] = process.argv;
scanMaildir(root, from, to, () => process.kill(process.pid, "SIGKILL"));
