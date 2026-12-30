import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inspect } from "./judge.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , host, out] = process.argv;
const cases = ["normal-1", "lost-1", "normal-2", "lost-2", "normal-3", "lost-3", "normal-4", "normal-5"];
const result = { project: "P58", scope: "B6 P58.C P58.X", role: "A0", trials: [], failures: [] };

for (const name of cases) {
  const dir = join(out, name);
  mkdirSync(dir, { mode: 0o700 });
  const interrupted = name.startsWith("lost");
  const read = file => readFileSync(join(dir, file), "utf8");
  const start = performance.now();
  function run(mode) {
    const before = performance.now();
    const proc = spawnSync(process.execPath, ["--conditions=source", "--experimental-transform-types",
      "--permission", "--allow-fs-read=" + host, "--allow-fs-read=" + dir, "--allow-fs-write=" + dir,
      join(host, "native.mjs"), mode, interrupted ? "lost" : "normal"],
    { cwd: dir, env: { HOME: dir, GITHUB_ACTIONS: "true" }, timeout: 18_000, killSignal: "SIGKILL", encoding: "utf8" });
    const { pid, signal, status: exit } = proc;
    const record = { mode, pid, signal, exit, elapsedMs: performance.now() - before,
      ...(proc.error && { error: proc.error.code }) };
    appendFileSync(join(dir, "processes.jsonl"), JSON.stringify(record) + "\n");
    if (proc.stderr) writeFileSync(join(dir, mode + ".stderr"), proc.stderr);
    assert.ifError(proc.error);
    assert.deepEqual([exit, signal], mode === "before" && interrupted ? [null, "SIGKILL"] : [0, null]);
    return record;
  }

  try {
    const producer = run("before");
    const restart = performance.now();
    const recovery = run("after");
    const reader = run("replay");
    const record = {
      before: JSON.parse(read("before.json")), after: JSON.parse(read("after.json")),
      replay: JSON.parse(read("replay.json")),
      effects: read("effects.jsonl").trimEnd().split("\n").map(line => JSON.parse(line)),
      processes: [producer.pid, recovery.pid, reader.pid], signal: producer.signal, exit: producer.exit,
      recoveredMs: performance.now() - restart,
    };
    inspect(record, interrupted);
    result.trials.push({ name, elapsedMs: performance.now() - start, ...record });
  } catch (error) {
    result.failures.push({ name, message: error.message, elapsedMs: performance.now() - start });
  }
}
result.commonScope = result.failures.length ? "incomplete" : "A0 covers this observation";
writeFileSync(join(out, "verdict.json"), JSON.stringify(result) + "\n");
console.log(JSON.stringify({ project: result.project, passed: result.trials.length, failures: result.failures }));
if (result.failures.length) process.exitCode = 1;
