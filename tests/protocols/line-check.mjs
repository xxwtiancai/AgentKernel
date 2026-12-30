import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { openStore } from "agentkernel-scheduler/sqlite";
import { canonical } from "agentkernel-scheduler/v2";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , language, archive] = process.argv;
const taskId = "9007199254740993";
const scope = canonical(["line", "shop"]);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

for (const [quantity, price] of [[37, 19], [13, 7]]) {
  const database = "orders-" + quantity + ".sqlite";
  const started = performance.now();
  const raw = execFileSync("./client", [database, String(quantity), String(price)], {
    encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, HOME: process.cwd(), NODE_NO_WARNINGS: "1" },
  });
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
