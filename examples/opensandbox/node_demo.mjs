// Bring an existing sandbox. Closing this connection leaves that sandbox running.
import assert from "node:assert/strict";
import { Sandbox } from "@alibaba-group/opensandbox";
import { Scheduler } from "agentkernel-scheduler";

async function check(sandbox) {
  const queue = new Scheduler(1);
  const started = [];
  function tool(label) {
    return () => {
      started.push(label);
      return sandbox.commands.run(["/bin/echo", label]);
    };
  }
  const settled = await Promise.allSettled([
    queue.run("build", tool("prepare")),
    queue.run("build", tool("suite")),
    queue.run("review", tool("review")),
  ]);
  const results = settled.map(result => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
  assert.deepEqual(started, ["prepare", "review", "suite"]);
  assert.deepEqual(results.map(r => r.exitCode), [0, 0, 0]);
  assert.deepEqual(results.map(r => r.logs.stdout[0].text.trim()), ["prepare", "suite", "review"]);
  const failed = await queue.run("review", () => sandbox.commands.run(["/bin/sh", "-c", "exit 7"]));
  assert.equal(failed.exitCode, 7);
  assert.equal(queue.status().used, 0);
  console.log("Node OpenSandbox:", started, "nonzero exit preserved:", failed.exitCode);
}

const sandbox = await Sandbox.connect({
  sandboxId: process.env.SANDBOX_ID,
  connectionConfig: {
    domain: process.env.OPEN_SANDBOX_DOMAIN,
    protocol: process.env.OPEN_SANDBOX_PROTOCOL || "https",
    apiKey: process.env.OPEN_SANDBOX_API_KEY,
  },
});
try {
  await check(sandbox);
} finally {
  await sandbox.close();
}
