import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inspect, trials } from "./judge.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.notEqual(process.getuid(), 0);
const [, , app, out] = process.argv;
const data = readFileSync(new URL("./workload.json", import.meta.url));
const { owner, backend } = JSON.parse(data);
const summary = [];
for (const [index, mode] of trials.entries()) {
  const root = join(out, String(index + 1));
  mkdirSync(root, { mode: 0o700 });
  const file = name => join(root, name);
  const read = name => existsSync(file(name)) ? readFileSync(file(name), "utf8") : null;
  const receipts = file("receipts");
  const ack = "receipts/settled.json";
  mkdirSync(receipts, { mode: 0o700 });
  writeFileSync(file("order.json"), data, { flag: "wx" });
  writeFileSync(file("calls.jsonl"), "", { flag: "wx" });
  const trace = [], start = performance.now();
  function submit(step, operation, actor) {
    const readOnly = (statSync(receipts).mode & 0o222) === 0;
    const child = spawnSync(process.execPath, ["--permission", "--allow-fs-read=" + app,
      "--allow-fs-read=" + root, "--allow-fs-write=" + root, join(app, "consumer.mjs"), operation,
      actor, step === "interrupted" ? "kill" : "run"], { cwd: root, encoding: "utf8", timeout: 5000, env: {} });
    assert.ifError(child.error);
    const { pid, status, signal } = child;
    const observed = { workspace: read("workspace"), slot: read("slot"),
      calls: read("calls.jsonl").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)),
      result: JSON.parse(read("price.json")), receipt: JSON.parse(read(ack)), output: read("invoice.txt") };
    trace.push({ step, pid, status, signal, readOnly, response: child.stdout.trim() || null, observed });
    writeFileSync(file("trace.json"), JSON.stringify(trace) + "\n", { flush: true });
    assert.deepEqual([status, signal], step === "interrupted" ? [null, "SIGKILL"] : [0, null], child.stderr);
  }
  submit("begin", "begin", owner);
  submit("busy", "child", backend);
  submit("yield", "yield", owner);
  if (mode === "blocked") {
    chmodSync(receipts, 0o500);
    try { submit("failed-write", "child", backend); }
    finally { chmodSync(receipts, 0o700); }
    submit("premature", "resume", owner);
    for (const [name, changed] of [["crossed", { backend: "mirror" }], ["old-attempt", { attempt: "pick-0" }]]) {
      writeFileSync(file(ack), JSON.stringify({ ...JSON.parse(read("price.json")), ...changed }), { flag: "wx" });
      submit(name, "repair", backend);
      unlinkSync(file(ack));
    }
    submit("repair", "repair", backend);
  } else if (mode === "lost") {
    submit("interrupted", "child", backend);
    submit("repair", "repair", backend);
  } else submit("child", "child", backend);
  submit("outsider", "resume", "outside");
  submit("resume", "resume", owner);
  submit("replay", "resume", owner);
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 60000);
  summary.push({ ...inspect(mode, trace), elapsedMs });
}
console.log(JSON.stringify({ project: "P09", scope: "independent serial order", A0: null, summary }));
