import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { openStore } from "agentkernel-scheduler/sqlite";
import { canonical } from "agentkernel-scheduler/v2";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , language, archive, rejections] = process.argv;
const taskId = "9007199254740993";
const scope = canonical(["line", "shop"]);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const options = {
  encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, HOME: process.cwd(), NODE_NO_WARNINGS: "1" },
};

mkdirSync("rejected");
for (const [quantity, price] of [
  ["65536", "65536"], ["4294967295", "4294967295"], ["4294967296", "0"], ["0", "4294967296"],
  ["9223372036854775807", "2"], ["1", "18446744073709551616"],
  ["-1", "1"], ["1", "-1"], ["-0", "1"], ["1", "+1"], ["", "1"], ["1", "01"],
  [" 1", "1"], ["1", "1.0"], ["1e2", "1"], ["1", "２"],
]) {
  const child = spawnSync("./client", ["rejected/order.sqlite", quantity, price], options);
  if (child.error) throw child.error;
  const files = readdirSync("rejected");
  const record = { language, archive, quantity, price, status: child.status, files };
  appendFileSync(rejections, JSON.stringify(record) + "\n");
  assert.deepEqual(files, [], JSON.stringify(record));
  assert.equal(child.status, 2, JSON.stringify(record));
  assert.equal(child.stderr, "invalid order\n");
  assert.equal(child.stdout, "");
}

for (const [quantity, price] of [[37, 19], [13, 7], [65535, 65537], [4294967295, 1], [0, 4294967295]]) {
  const database = "orders-" + quantity + ".sqlite";
  const started = performance.now();
  const raw = execFileSync("./client", [database, String(quantity), String(price)], options);
  const expected = String(quantity * price);
  assert.equal(raw, expected + "\n");
  const store = openStore(database, scope);
  try {
    const { graph, instances } = store.read();
    assert.deepEqual(graph.tasks.map(t => [t.id, t.status, t.input, t.result]),
      [[taskId, "succeeded", String(quantity), expected]]);
    assert.equal(graph.attempts.length, 1);
    const [attempt] = graph.attempts;
    assert.equal(attempt.phase, "ended");
    assert.equal(attempt.grant, undefined);
    assert.equal(instances.length, 2);
    assert.deepEqual(instances.map(turn => turn.attempt), [attempt.id, attempt.id]);
    assert.equal(new Set(instances.map(turn => turn.grant)).size, 2);
    assert.deepEqual(graph.pending, []);
    assert.deepEqual(graph.mail.map(m => [m.kind, m.from, m.to, m.body]), [
      ["question", "worker", "owner", "单价🌲?"],
      ["answer", "owner", "worker", String(price)],
      ["result", "worker", "owner", expected],
    ]);
    assert.equal(graph.mail[1].replyTo, graph.mail[0].id);
    assert.ok(graph.mail.every(m => m.task === taskId && m.attempt === attempt.id));
    console.log(JSON.stringify({ language, archive, quantity, price, result: raw.trim(),
      revision: graph.revision, elapsedMs: performance.now() - started,
      snapshot: hash(canonical(graph)), database: hash(readFileSync(database)) }));
  } finally {
    store.close();
  }
}
