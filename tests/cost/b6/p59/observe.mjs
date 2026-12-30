import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inspect, workload } from "./judge.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , app, out] = process.argv;
const forward = ["billing", "review"];
const reverse = ["review", "billing"];
const summary = [];

function observe(name, interrupted) {
  const root = join(out, name);
  mkdirSync(root);
  const stages = {};
  const identities = new Map();
  for (const name of ["reads.jsonl", "appended.jsonl"]) {
    writeFileSync(join(root, name), "", { flag: "wx", flush: true });
  }
  for (const group of ["quarantine", "queue"]) {
    for (const route of [forward, reverse]) mkdirSync(join(root, group, ...route), { recursive: true });
  }
  const enqueue = (name, data) => writeFileSync(join(root, "queue", ...forward, name), data,
    { flag: "wx", flush: true });
  for (const [file, raw] of Object.entries(workload)) {
    if (file !== "05-conflict.json") enqueue(file, raw);
  }

  const read = file => readFileSync(join(root, file), "utf8");
  const lines = file => {
    const text = read(file);
    return text === "" ? [] : text.trimEnd().split("\n").map(s => JSON.parse(s));
  };
  function files(group) {
    const result = {};
    for (const route of [forward, reverse]) {
      const directory = join(group, ...route);
      for (const file of readdirSync(join(root, directory))) {
        assert.equal(Object.hasOwn(result, file), false);
        assert.equal(file === "reply.json", route === reverse);
        result[file] = read(join(directory, file));
      }
    }
    return result;
  }
  function inbox() {
    const rows = [];
    for (const [from, to] of [forward, reverse]) {
      const directory = join("inbox", to, from);
      if (!existsSync(join(root, directory))) continue;
      for (const file of readdirSync(join(root, directory)).sort()) {
        const path = join(directory, file);
        const stat = statSync(join(root, path), { bigint: true });
        const key = [stat.dev, stat.ino, stat.mtimeNs].join(":");
        if (identities.has(path)) assert.equal(key, identities.get(path), "Replaced " + path);
        identities.set(path, key);
        const row = JSON.parse(read(path));
        assert.deepEqual([file, row.from, row.to], [row.id + ".json", from, to]);
        rows.push(row);
      }
    }
    return rows;
  }
  function run(stage, program, ...args) {
    const start = performance.now();
    const child = spawnSync(process.execPath, ["--permission", "--allow-fs-read=" + app,
      "--allow-fs-read=" + root, "--allow-fs-write=" + root, join(app, program), ...args],
    { cwd: root, encoding: "utf8", env: {}, timeout: 5000 });
    const elapsedMs = performance.now() - start;
    assert.ifError(child.error);
    const { pid, status, signal } = child;
    const observed = { pending: files("queue"), quarantine: files("quarantine"), inbox: inbox(),
      reads: lines("reads.jsonl"), appended: lines("appended.jsonl") };
    stages[stage] = { pid, status, signal, elapsedMs, observed, files: Object.fromEntries(identities) };
    writeFileSync(join(root, "observations.json"), JSON.stringify(stages) + "\n", { flush: true });
    assert.deepEqual([status, signal], stage === "interrupted" ? [null, "SIGKILL"] : [0, null], child.stderr);
  }

  const start = performance.now();
  run("offline", "dispatch.mjs", ...forward);
  assert.equal(existsSync(join(root, "inbox")), false);
  mkdirSync(join(root, "inbox", ...reverse), { recursive: true });
  if (interrupted) run("interrupted", "dispatch.mjs", ...forward, "order");
  run("online", "dispatch.mjs", ...forward);
  enqueue("02-request.json", workload["02-request.json"]);
  enqueue("05-conflict.json", workload["05-conflict.json"]);
  run("replay", "dispatch.mjs", ...forward);
  run("answered", "reader.mjs", ...reverse);
  mkdirSync(join(root, "inbox", ...forward), { recursive: true });
  run("replied", "dispatch.mjs", ...reverse);
  run("read", "reader.mjs", ...forward);
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 60000);
  return { name, elapsedMs, ...inspect(JSON.parse(read("observations.json")), interrupted) };
}

for (const trial of ["normal-1", "lost-1", "normal-2", "lost-2", "normal-3", "lost-3", "normal-4", "normal-5"]) {
  summary.push(observe(trial, trial.startsWith("lost-")));
}
console.log(JSON.stringify({ case: "P59.C P59.R B6", scope: "independent file mailbox", native: null, summary }));
