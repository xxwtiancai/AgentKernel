import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import pino from "pino";
import { openDaemonDatabase } from "./src/server/database/index.ts";
import { createAgentMessageDelivery } from "./src/server/agent/agent-messages/delivery.ts";
import { agentMessageQueueSchema, createSqliteAgentMessageQueueStore }
  from "./src/server/agent/agent-messages/internal/sqlite-store.ts";

const [, , home, output] = process.argv;
const logger = pino({ level: "silent" });
mkdirSync(home, { recursive: true });
writeFileSync(output, "", { flag: "wx" });
const database = openDaemonDatabase({ path: join(home, "paseo.db"), logger, modules: [agentMessageQueueSchema] });
const store = createSqliteAgentMessageQueueStore(database);
const write = promisify(execFile);
const errors = [];
let busy = true;
const delivery = createAgentMessageDelivery({
  store, paseoHome: home,
  isRunning: () => busy,
  isolateMessage: (recipient, id) => recipient === "review" && /^ak2-[a-f0-9]{64}$/.test(id),
  resolveSenderAccount: ({ accountId }) => ({
    id: accountId, label: accountId, service: false,
    permissions: ["workspace.read", "workspace.write", ...(accountId === "editor" ? ["automation.manage"] : [])],
  }),
  async dispatch({ recipientId, messageIds, prompt, caller, authorsByMessageId, admit }) {
    assert.equal(busy, false);
    assert.equal(admit(), true);
    busy = true;
    const packet = { recipientId, messageIds, text: prompt, accountId: caller.account.id,
      permissions: caller.account.permissions, authors: messageIds.map(id => authorsByMessageId.get(id)?.accountId) };
    const started = write(process.execPath, ["./receiver.mjs", output, JSON.stringify(packet)], { timeout: 5000 })
      .then(() => undefined);
    return { disposition: "turn_started", started };
  },
  onError(error) { errors.push(error.message); },
});

const rows = [
  ["first", "editor", "Hello"],
  ["ak2-short", "peer", "Hello"],
  ["ak2-" + "a".repeat(64), "editor", "Review"],
  ["ak2-" + "b".repeat(64), "peer", "Review"],
  ["ordinary", "peer", "Review"],
  ["ak2-" + "C".repeat(64), "editor", "Continue"],
];

try {
  await delivery.start();
  for (const recipientId of ["review", "other"]) {
    const before = readFileSync(output, "utf8");
    for (const [messageId, accountId, text] of rows) {
      const receipt = await delivery.enqueue({ recipientId, messageId, text,
        author: { accountId, label: accountId }, activeTurnBehavior: "queue" });
      assert.equal(receipt.status, "queued");
    }
    const waiting = async () => (await delivery.list(recipientId)).items.map(m => m.id);
    assert.deepEqual(await waiting(), rows.map(row => row[0]));
    assert.equal(readFileSync(output, "utf8"), before);
    let left = rows.length;
    while (left) {
      busy = false;
      delivery.notifyTurnEnded(recipientId);
      await delivery.runInOrder(recipientId, async () => {});
      assert.deepEqual(errors, []);
      assert.equal(busy, true);
      const remaining = await waiting();
      assert.ok(remaining.length < left);
      assert.deepEqual(remaining, rows.slice(rows.length - remaining.length).map(row => row[0]));
      left = remaining.length;
    }
  }
  assert.deepEqual(await store.listAll(), []);
} finally {
  await delivery.close();
  database.close();
}
