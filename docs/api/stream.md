# Commit an input stream with its SQLite effects

Use `openStream(db, binding)` from `agentkernel-scheduler/sqlite` on
the same SQLite connection as your [host store](sqlite.md).
The stream tracks which inputs the host has processed. It does not
dispatch work or acknowledge an external receiver.

## Register a source

Use a stable scope, source, partition, run and recipient. Each partition
has its own position. Choose a protocol and a positive integer generation.
Increment the generation only when the source starts a new stream. The
first write in a newer generation fences older handles. A protocol
change also requires a new generation.

```js
const binding = {
  scope: "build", source: "tracker", partition: "reviews",
  run: "build-51", recipient: "lead", generation: 1, protocol: "dense",
};
const stream = openStream(db, binding);
const authority = { stream: binding, principal: "@host", authorized: true };
```

Derive `authority` from current, authenticated host facts on each call.
Do not copy authorization or page proofs from untrusted payloads. To
detect local rollback, supply `authority.expected` from an independent
committed position. A mismatch blocks reads and writes with code
`stale`. A local copy alone cannot prove that an older backup is current.

## Process a dense input

Use one positive sequence number per immutable input. The first number
is 1. The following example assumes a prepared insert on the same
connection. A host can instead apply the validated input through its
SQLite domain store.

```js
const event = { kind: "item", sequence: 2, id: "m2", value: "approved" };
const processInput = item => {
  insert.run(item.id, item.value);
  return true;
};
stream.commit(event, authority, processInput);
stream.commit({ ...event, sequence: 1, id: "m1" }, authority, processInput);
const position = stream.read(authority);
```

The first write buffers `m2` at position 0. The second processes `m1`
and `m2` in order and advances the position to 2. If either handler
throws or returns anything except `true`, the transaction rolls back.
The earlier buffered input remains available. Keep work inside the
handler synchronous. Recheck the live authority for each buffered
item. Never make network calls or publish external effects there.

You can call `commit` inside a host transaction. In that case its
result is provisional. After the outermost commit, use `read` to obtain
the position for the source acknowledgment. A read on an active
transaction is rejected.

## Process gaps and opaque cursors

A sparse stream accepts the next consecutive numbered item. A higher
item returns `rescan` without advancing the position. Retrieve the
authoritative page before retrying. This handles sources such as
[Orca's coalesced progress records](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/peer-runs/peer-run-queue-sql.ts#L68-L104).

The host passes a verified `{ stream: binding, page }` in
`authority.proof`. The binding and the complete canonical input must
match. Use one of the following inputs.

| Protocol | Input | Required evidence |
| --- | --- | --- |
| `sparse` | `{ kind: "page", after, next, items }` | The source returned the complete range after the current number through `next`. Items have strictly increasing sequence numbers in that range. |
| `sparse` | `{ kind: "replacement", after, item, replaces }` | The source confirms the numbered item replaces every skipped sequence in order. For example, an item at 7 after 4 requires `[5, 6]`. |
| `opaque` | `{ kind: "cursor", after, next, items }` | The initial cursor is `null`. Fetch pages serially. Each item has an `id` and a `value`. The entire page and its new cursor commit together. |

Each immutable source version needs its own stable ID. Use separate IDs
for distinct versions of a mutable progress record. Reuse the same ID
on replay. A matching item is processed at most once. An ID bound to
different content or a reused cursor with changed contents raises
`conflict`. A missing proof requests a rescan. A mismatched proof raises
`denied`. Invalid inputs stop only the affected transaction. Other
partitions can continue.

Back up the stream tables with the host database. A single-domain
migration image does not include these independent transport records.
Reconcile the source's durable position before restoring delivery.
