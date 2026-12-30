import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { digest, host, read, save, trials } from "./transfer.mjs";

const [, , dir, name, key, task, inputDigest, receiver] = process.argv;
assert.equal(host(), receiver);
assert.ok(trials.includes(name));
const source = read(0);
assert.equal(digest(source), inputDigest);
const [head, ...rows] = source.trimEnd().split("\n");
assert.equal(head, "order\taccount\tstatus\tcents");
appendFileSync(join(dir, "starts.jsonl"), JSON.stringify({ name, key, task, pid: process.pid }) + "\n", { flush: true });
const seen = new Map(), totals = new Map();
for (const line of rows) {
  const [order, account, status, raw] = line.split("\t");
  if (seen.has(order)) {
    assert.equal(seen.get(order), line);
    continue;
  }
  seen.set(order, line);
  if (status === "pending") continue;
  assert.ok(["paid", "refund"].includes(status));
  const item = totals.get(account) ?? { count: 0, balance: 0 };
  item.count++;
  item.balance += Number(raw) * (status === "refund" ? -1 : 1);
  totals.set(account, item);
}
const output = "account,count,net_cents\n" + [...totals.keys()].sort().map(account => {
  const { count, balance } = totals.get(account);
  return [account, count, balance].join(",") + "\n";
}).join("");
save(join(dir, name + ".csv"), output);
appendFileSync(join(dir, "effects.jsonl"), JSON.stringify({ name, key, task, pid: process.pid,
  output: digest(output) }) + "\n", { flush: true });
