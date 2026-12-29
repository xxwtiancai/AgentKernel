// A dependency-free Node example. Run with npm run demo from the repository.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Scheduler } from "agentkernel-scheduler";

const execute = promisify(execFile);
const queue = new Scheduler(1);
const started = [];
const cwd = await mkdtemp(join(tmpdir(), "agentkernel-"));

function check(name, ...args) {
  return async () => {
    started.push(name);
    console.log("Starting", name);
    return execute(process.execPath, args, { cwd });
  };
}

try {
  await writeFile(join(cwd, "cart.cjs"), "exports.total = xs => xs.reduce((a,b) => a+b, 0);");
  await writeFile(join(cwd, "cart.test.cjs"),
    "require('node:assert').equal(require('./cart.cjs').total([2,3]), 5);");
  const results = await Promise.allSettled([
    queue.run("build", check("compile", "--check", "cart.cjs")),
    queue.run("build", check("full suite", "--test", "cart.test.cjs")),
    queue.run("review", check("quick check", "-e",
      "require('node:assert').equal(require('./cart.cjs').total([]), 0);")),
  ]);
  const error = results.find(result => result.status === "rejected");
  if (error) throw error.reason;
  assert.deepEqual(started, ["compile", "quick check", "full suite"]);
  console.log("All checks passed.", queue.status());
} finally {
  await rm(cwd, { force: true, recursive: true });
}
