import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "./judge.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const root = process.env.CONSUMERS;
const previous = "0.2.0-g5.15";
const current = process.env.CURRENT_VERSION;
assert.ok(current && current !== previous);
for (const name of ["normal", "interrupted-1", "interrupted-2", "interrupted-3"]) {
  test("F10 M20.5 two installed SQLite consumers keep one invoice through upgrade and handback " + name, t => {
    const cwd = join(process.env.OUT, name);
    mkdirSync(cwd);
    const interrupted = name !== "normal";
    writeFileSync(join(cwd, "currency.txt"), "EUR", { flag: "wx" });
    const child = spawnSync(process.execPath, [join(root, "previous/consumer.mjs"), "begin"], {
      cwd, encoding: "utf8", input: JSON.stringify({ interrupted }), timeout: 45000,
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    const read = file => readFileSync(join(cwd, file), "utf8");
    const lines = file => read(file).trimEnd().split("\n").map(row => JSON.parse(row));
    const versions = lines("versions.jsonl");
    assert.deepEqual(versions.map(v => [v.mode, v.version]), [
      ["begin", previous], ["upgrade", current], ...(interrupted ? [["crash", current]] : []),
      ["advance", current], ...(interrupted ? [["crash", current]] : []),
      ["finish", previous], ["verify", current],
    ]);
    assert.equal(new Set(versions.map(v => v.pid)).size, versions.length);
    const run = { ...JSON.parse(child.stdout), receipts: lines("confirmed.jsonl"), effects: lines("calls.jsonl"),
      invoice: read("invoice.txt"), interruptions: interrupted ? lines("interruptions.jsonl") : [] };
    assert.deepEqual(run.interruptions.map(i => i.pid), versions.filter(r => r.mode === "crash").map(v => v.pid));
    assert.deepEqual(lines("mailbox.jsonl"),
      [run.effects[1], run.effects[3]].map(({ id, target, body }) => ({ id, target, body })));
    inspect(run, interrupted);
    writeFileSync(join(cwd, "verified.json"), JSON.stringify(run) + "\n", { flag: "wx" });
    t.diagnostic(JSON.stringify({ name, previous, current,
      interrupts: run.interruptions.length, effects: run.effects.length, result: run.final.result }));
  });
}
