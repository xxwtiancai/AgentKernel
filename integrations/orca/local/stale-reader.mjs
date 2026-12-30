import { createRequire } from "node:module";
import { once } from "node:events";
import assert from "node:assert/strict";

const { OrchestrationDb } = createRequire(import.meta.url)("./original.cjs");
const [, , file, runId, generation] = process.argv;
const db = new OrchestrationDb(file);
const params = { runId, consumerGeneration: Number(generation) };
try {
  const batch = db.runDeliveries.getOrCreateRunDelivery(params);
  assert.equal(batch.messages.length, 1);
  const resume = once(process, "message");
  process.send({ delivery: batch.delivery.id, subject: batch.messages[0].subject });
  await resume;
  const rejected = [];
  for (const attempt of [
    () => db.runDeliveries.acknowledgeRunDelivery({ ...params, deliveryId: batch.delivery.id, taker: { kind: "shell" } }),
    () => db.runDeliveries.getOrCreateRunDelivery(params),
  ]) {
    try {
      attempt();
      assert.fail("Fenced process unexpectedly succeeded");
    } catch (error) {
      assert.equal(error.code, "consumer_fenced");
      rejected.push(error.code);
    }
  }
  process.send({ rejected });
} finally {
  db.close();
  process.disconnect();
}
