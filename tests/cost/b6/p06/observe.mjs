import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cases, inspect } from "./judge.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.notEqual(process.getuid(), 0);
const [, , app, work, out] = process.argv;
const summary = [];
const failures = [];
const permissions = dir => ["--permission", "--allow-fs-read=" + app, "--allow-fs-read=" + dir, "--allow-fs-write=" + dir];
const home = dir => ({ HOME: dir, GITHUB_ACTIONS: "true" });

async function run(mode, trial, folder) {
  const sender = join(folder, "sender"), recipient = join(folder, "recipient");
  for (const dir of [sender, recipient]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  function receive(op, packet) {
    const args = [...permissions(recipient), join(app, "receiver.mjs"), join(recipient, "inbox.sqlite"), op];
    if (packet) args.push(JSON.stringify(packet));
    const child = spawnSync(process.execPath, args, { cwd: recipient, env: home(recipient), timeout: 5000, encoding: "utf8" });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  }

  const start = performance.now();
  let deliveries = 0;
  function invoke(phase) {
    const child = fork(join(app, "host.mjs"), [phase, sender], {
      cwd: sender, env: home(sender), execArgv: permissions(sender), timeout: 30000,
    });
    return new Promise((resolve, reject) => {
      let failure, killed = false;
      child.on("error", reject);
      child.on("message", event => {
        try {
          assert.equal(event.pid, child.pid);
          assert.ok(!killed && !failure);
          if (event.kind !== "notice") {
            assert.ok(["queued", "restored", "completed", "reopened"].includes(event.kind));
            assert.equal(trial[event.kind], null);
            trial[event.kind] = event;
            return;
          }
          assert.ok(++deliveries <= 3);
          const skip = mode === "reject" && deliveries === 1;
          const receipt = receive(skip ? "refuse" : "receive", event);
          assert.equal(receipt.wire, event.note.id);
          if (mode === "lost" && deliveries === 1) {
            assert.equal(receipt.outcome, "applied");
            assert.equal(receive("read").effects.length, 1);
            trial.fault = { sender: child.pid, wire: receipt.wire, after: deliveries };
            killed = child.kill("SIGKILL");
            assert.ok(killed);
          } else {
            child.send(receipt.outcome === "rejected" ? "refused" : "accepted");
          }
        } catch (error) {
          failure ??= error;
          child.kill("SIGKILL");
        }
      });
      child.once("close", (code, signal) => {
        if (failure) return reject(failure);
        if (killed && signal === "SIGKILL") {
          trial.fault.signal = signal;
        } else if (killed || code !== 0 || signal !== null) {
          return reject(new Error("Host " + phase + " exited " + [code, signal].join("/")));
        }
        resolve();
      });
    });
  }
  try {
    await invoke("start");
    if (mode === "lost") await invoke("resume");
    await invoke("read");
  } finally {
    Object.assign(trial, receive("read"), { elapsedMs: performance.now() - start });
  }
}

for (const [index, mode] of cases.entries()) {
  const trial = { mode, queued: null, restored: null, completed: null, reopened: null, fault: null };
  try {
    await run(mode, trial, join(work, String(index)));
    summary.push(inspect(mode, trial));
  } catch (error) {
    failures.push({ index, mode, reason: error.message });
    console.error(error);
  } finally {
    writeFileSync(join(out, index + ".json"), JSON.stringify(trial) + "\n");
  }
}
const complete = failures.length === 0 && summary.length === cases.length;
console.log(JSON.stringify({ project: "P06.R", role: "A0", summary, failures, complete,
  commonScope: complete ? "reuse A0 as A1" : "unconfirmed", upstreamChanges: 0,
  receiver: "durable unique delivery ID", reduction: null, paidCalls: 0 }));
if (!complete) process.exitCode = 1;
