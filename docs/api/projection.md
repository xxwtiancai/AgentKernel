# Inspect a SQLite coordination domain

`openProjection(db, scope)` from `agentkernel-scheduler/sqlite` exposes a
persistent summary of a [host store](sqlite.md#participate-in-a-host-transaction).
Pass a synchronous SQLite connection to the same local database and the
exact host scope. The application owns the connection. The summary never
contains task inputs, message bodies, answers, results, or grant IDs.

## Read a committed position

The host supplies a trusted watermark for each call. It contains `scope`,
`generation`, and the last committed graph `revision`. Use a watermark
from the authoritative writer. Keep it independent of the database backup
when checking for rollback. Verify the reader's access before exposing
the summary.

```js
import { openProjection } from "agentkernel-scheduler/sqlite";

const projection = openProjection(db, "review");
const mark = { scope: "review", generation: 1, revision: 42 };
const preview = projection.replay(mark);
if (preview.kind !== "blocked") {
  const result = projection.sync(mark);
  if (result.kind !== "blocked") console.log(result.view.counts);
}
```

Here 42 represents an example committed revision. A successful preview
does not guarantee that the same watermark is still current at sync time.

| Method | Result |
| --- | --- |
| `read(mark)` | Returns `current` with the saved view, `behind` with the old revision or `null`, or `blocked`. |
| `replay(mark)` | Previews the repair that `sync` would apply, including any complete sequence of changes. |
| `sync(mark)` | Updates the checkpoint in one transaction. Repeating a current sync changes no rows. |

`read` and `replay` work on read-only connections. They neither move the
cursor nor install any tables. Call all three methods outside application
transactions. No method invokes a worker, claims an action, consumes a
message, or modifies the authoritative domain.

## Check the result

A view contains the cursor fields and `counts`. Task counts include
`tasks`, `blocked`, `waiting`, `uncertain`, `succeeded`, `failed`, and
`cancelled`. The outbox counts `ready`, `inflight`, and `unknown` refer to
actions. Other fields count `openGates`, held `grants`, `pendingMail`, and
command `receipts`.

- `current` means the persisted summary matches the source at the supplied position.
- `replay` includes a view and ordered frames. A frame maps `previous` to
  `revision` and carries the new counts. One atomic decision can advance
  several graph revisions. Its intermediate states were never committed.
- `snapshot` with reason `initial` starts the checkpoint. Reason `gap`
  replaces an incomplete or inconsistent history with the current
  authoritative summary. It does not invent intermediate frames.
- `blocked` refuses an unverified watermark, a missing or invalid source,
  a different scope or generation, a stale caller, or a regressed source.
  A stale caller needs a fresh watermark. On regression, fence writers
  and compare the trusted external records before resuming work.

## Storage and limits

The first successful sync installs `agentkernel_projection`,
`agentkernel_projection_changes`, and an update trigger. Each enrolled
scope shares one checkpoint. Its writers record the previous and new
counters in the same transaction as each host update. This adds aggregate
queries to the write path. The trigger keeps at most 1,000 revisions
of outstanding changes. Sync removes the consumed records. Rollback
undoes both the domain change and its projection record.

This read model reports counts. It cannot authorize an effect or restore
a writable host database. An old database and an equally old watermark
cannot reveal a rollback on their own. Use separate external evidence
for pending deliveries, receipt retention, and irreversible writes.
