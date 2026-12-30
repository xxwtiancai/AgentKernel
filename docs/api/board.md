# An issue board with durable workflow inputs

Use `openBoard(db, scope, source)` from `agentkernel-scheduler/sqlite` on a local SQLite connection. Use a different scope for each project. The source identifies the authenticated tracker and repository or chat workspace. Keep it stable when an event arrives through more than one transport.

## Connect the board

```js
import { DatabaseSync } from "node:sqlite";
import { openBoard, openFlows } from "agentkernel-scheduler/sqlite";

const db = new DatabaseSync("issues.sqlite");
db.exec("PRAGMA busy_timeout=5000");
const flows = openFlows(db, "docs");
flows.define({
  id: "draft", version: "v1", initial: "write",
  states: {
    write: { id: "write", worker: "editor", on: { ready: { terminal: "done" } } },
  },
});
const board = openBoard(db, "docs", "tracker/7");

export function assign(ticket, actor) {
  return board.apply({
    kind: "create", item: ticket.id, id: ticket.delivery, title: ticket.title,
    revision: ticket.revision, workflow: "draft", version: "v1", owner: "editor",
  }, actor);
}
```

Authenticate every operation in the host. Supply a fresh `BoardActor` with `authorized`, `principal`, `instance`, `generation`, `permissions`, `scope`, and `source`. Derive these values from trusted host records. Keep them separate from incoming data. A board grants access at the source level. Partition sources when different items require separate access.

| Operation | Permission | Effect |
| --- | --- | --- |
| `read(item, actor)`, `list(actor)` | `read` | Return column, owner, prerequisites, and block reasons. Lists sort by descending priority, then item key. |
| `apply(event, actor)` | `manage` | Create, assign, change the head, hold, release, close, reopen, or retry. |
| `apply(comment, actor)` | `receive` | Append a message reference to the next input. |
| `apply(approval, actor)` | `approve` and `human: true` | Record a named decision for one revision and head. |
| `apply(check, actor)` | `check` | Record the latest check of the current pull request head. |
| `claim(item, actor)`, `finish(item, run, actor)` | `claim` | Start a workflow and later read back its committed outcome. |
| `finish(item, run, actor)` after cancellation with outstanding effects | `retire` and `retiredRun` | Confirm retirement of that exact run after the host verifies cessation. |
| `take(item, actor)`, `outstanding(item, actor)`, `record(write, evidence, actor)` | `write` | Authorize publication, query a previous send, or record the receiver's evidence. |

## Protect a project against stale restores

For a project with an independent [workflow watermark](flows.md#recovering-an-interrupted-claim), supply the same authority to the board and its workflow store.

```js
const options = { authority: () => positions.current("docs") };
const flows = openFlows(db, "docs", options);
const board = openBoard(db, "docs", "tracker/7", options);
```

The host's synchronous `positions.current` returns the active writer generation and minimum committed revision. Keep this record outside the restored database. After each outer commit, persist `flows.watermark()` there before sending any external effect. The revision covers board deliveries, workflow transitions, publication attempts and receipts. An exact replay leaves the revision unchanged.

After a transfer, reopen both handles at the independently recorded position. Old handles and restored copies behind that position reject operations with `stale`. A change of database writer preserves the original claimant and publisher identities. Use the original publisher's current authorization to settle pending writes.

## Translate events

Map a tracker issue, pull request, or chat thread to one stable `item`. For GitHub, use the repository's immutable ID in `source` and the issue number as the item key. Use the same source event ID on every ingress path. Preserve the comment ID and edit version for a comment. A delivery retry keeps its original ID. The board rejects conflicting reuse. Keep private content in host storage and pass a reference as the comment body.

The host supplies a monotonic item revision for each state change. Serialize concurrent updates against a trusted source snapshot. Delivery order alone cannot identify a stale close, reopen, or assignment. A delayed comment remains independently addressable after closure. Only an explicit newer `reopen` permits more work.

Specify a pull request's commit in `create.head`. Send a newer `head` revision on each synchronization. Check and approval events carry `revision`, `head`, a strictly increasing `sequence`, and `passed`. Use null for an issue head. A newer revision invalidates prior decisions. Only the latest check can qualify a completed pull request for publication. Map a required suite to one aggregate check after the host verifies every result.

## Execute and resume

At creation, supply optional `goal`, `team`, `batch`, `milestone`, `priority`, `labels`, `thread`, and `after`. Create prerequisites first. Set `approval: true` to require a named decision before work starts. A hold survives dependency completion. Board columns reflect these facts. A direct column change cannot bypass them.

`claim` consumes one [trigger](triggers.md) and starts one [workflow](flows.md) in a single transaction. Use the returned ID with `flows.read`. Claim executable steps after the outer transaction commits. Delegate fan-out, review, and selective rework to the workflow. The board keeps each run's issue revision, head, session key, input position, prerequisite run IDs, and event IDs. The workflow input also carries the comment references.

Call `finish` with the board claimant's identity. The board reads the actual workflow result. An intervening comment leaves a separate continuation in the same session. A stale result cannot consume comments or publish. A cancelled workflow with an outstanding claim blocks replacement until the host proves retirement. Failed work requires an explicit retry or a newer state revision.

## Publish a result

`take` returns one committed write intent. A `merge_ready` intent describes a review result. It never performs a merge. Enforce the expected revision and head again at the receiver and use the intent ID as its idempotency key. Keep the original write and pass it to `record` with the receiver's evidence.

- `accepted` closes the write. Duplicate acknowledgements have no additional effect.
- `not-sent` requires proof that no write occurred or can still occur. A retry keeps the ID and advances the attempt.
- `unknown` blocks another publication. Use `outstanding` and the original identity to reconcile the write against the receiver.

When the host verifies that a callback originated in the board, set `actor.origin` to the corresponding write ID. The board consumes the callback without another run. External callers supply neither this proof nor the authority to retire a worker.

The board stores its state in the host database. It needs an authenticated connector for live webhooks and writeback. The isolated checks use local SQLite receivers and file observations.
