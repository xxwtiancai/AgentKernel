import { createHash } from "node:crypto";
import { openDaemonDatabase } from "./server/database/index.js";
import {
  agentMessageQueueSchema,
  createSqliteAgentMessageQueueStore,
} from "./server/agent/agent-messages/internal/sqlite-store.js";

const shadow = process.argv[2] === "shadow";
const decide = shadow ? (await import("agentkernel-scheduler/v2")).decidePart : null;
const recipient = "review";
const at = "2026-12-30T00:00:00.000Z";
const advice = [];

function observe(items) {
  if (!decide) return;
  const tasks = items.map(({ id, recipientId, held, state }) => Object.freeze({
    id, target: recipientId, lane: recipientId, status: held || state !== "queued" ? "blocked" : "ready",
    input: "", owner: "owner", epoch: 0, after: [], waitsFor: [],
  }));
  advice.push(decide({
    kind: "selection", tasks: Object.freeze(tasks), attempts: [], capacity: 1,
    targets: { [recipient]: { instance: recipient, state: "idle",
      caps: { routes: ["queue"], cancel: false, lookup: false, dedup: false } } },
  }));
}

const db = openDaemonDatabase({ path: ":memory:", modules: [agentMessageQueueSchema], logger: console });
try {
  const queue = createSqliteAgentMessageQueueStore(db);
  const admission = [];
  const start = process.hrtime.bigint();
  for (const [id, fingerprint] of [["M1", "a"], ["M2", "b"], ["M2", "b"], ["M2", "c"], ["M3", "d"]]) {
    const result = await queue.enqueue({
      recipientId: recipient, id, fingerprint, text: fingerprint, enqueuedAt: at,
      author: { accountId: "owner" }, attachments: [], source: null, unarchive: false,
      clearPendingPermissions: false, urgency: null, held: false,
    });
    admission.push(result.status);
  }
  const held = await queue.markHeld(recipient);
  observe(held);
  const prefix = await queue.promote(recipient, "M2", "steer");
  observe(prefix.items);
  const first = prefix.promoted[0].id;
  const claimed = await queue.markDispatching(recipient, [first], at);
  const secondClaim = await queue.markDispatching(recipient, [first], at);
  const withdrawal = await queue.withdraw(recipient, first);
  const elapsedNs = Number(process.hrtime.bigint() - start);
  const output = db.read(sql => {
    const rows = sql.all("SELECT * FROM agent_message_queue_items ORDER BY recipient_id, seq");
    const ids = list => list.map(item => item.id);
    return {
      facts: {
        version: sql.get("SELECT version FROM schema_versions WHERE module = 'agent_message_queues'").version,
        journal: sql.get("PRAGMA journal_mode").journal_mode,
        admission,
        held: ids(held.filter(row => row.held)),
        promoted: ids(prefix.promoted),
        claimed: ids(claimed),
        secondClaim: ids(secondClaim),
        withdrawal: withdrawal.status,
        nextSeq: sql.get("SELECT next_seq FROM agent_message_queue_recipients WHERE recipient_id = ?", recipient).next_seq,
        rows: rows.map(r => [JSON.parse(r.id_json), r.seq, r.state, r.held, r.urgency, JSON.parse(r.author_json).accountId]),
      },
      changes: sql.get("SELECT total_changes() AS n").n,
      rowDigest: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
      advice, sqlite: process.versions.sqlite, node: process.version, elapsedNs,
      maxRSSKiB: process.resourceUsage().maxRSS,
    };
  });
  console.log(JSON.stringify(output));
} finally {
  db.close();
}
