# Select a mailbox page

`selectMail(snapshot, request)` from `agentkernel-scheduler/v2` selects
unread message IDs without loading bodies, recording a read, or
acknowledging delivery.

```js
import { selectMail } from "agentkernel-scheduler/v2";

const reader = { scope: "project", actor: "W", instance: "W-7", generation: 2 };
const snapshot = {
  reader, revision: 12, authorized: true, complete: true, order: "priority",
  entries: [
    { scope: "project", id: "N", to: "W", generation: 2, sequence: 1,
      type: "note", priority: "normal", visible: true, unread: true },
    { scope: "project", id: "Q", to: "W", generation: 2, sequence: 2,
      type: "question", priority: "urgent", visible: true, unread: true },
  ],
};
const request = { ...reader, revision: 12, types: ["note", "question"], limit: 1 };
const page = selectMail(snapshot, request);
if (page.kind === "selected" && page.hasMore) {
  const rest = selectMail(snapshot, { ...request, after: page.next });
  console.log(page.messageIds, rest);
}
```

The first page contains `Q`. The second contains `N` and has no continuation.

## Read authority

The host authenticates the [reader](membership.md). It supplies the current
identity, authorization result, and complete metadata at one revision.
Each envelope names the recipient and its generation. The host supplies
`visible` for this reader and `unread` for this recipient. Keep these facts
outside the caller's query. Recheck authorization and the revision before
fetching bodies, issuing actions, or committing receipts.

The query names the same scope, actor, instance, generation, and revision.
`types` narrows visible messages. An empty list selects none. Repeated names
have no effect. Set `limit` to a positive safe integer. Use a unique ID and
a unique nonnegative safe integer sequence per recipient generation in
the scope.

## Ordering and continuation

In `priority` mode, the selector merges the requested types by urgent, high,
then normal priority. The lowest sequence wins within each priority.
The selector chooses up to the limit and presents those messages in
sequence order. In `fifo` mode, sequence alone determines both orders.

When `hasMore` is true, pass `next` as `after` to read the following page.
The cursor tracks the last priority selection, which can differ from
the last displayed ID. It binds the identity, revision, channel order,
and set of types. The page size can change. The host owns physical
pagination and caching. Advance the revision when ordering, visibility,
or read state changes. Treat the cursor as a position only.

## Unknown results

| Reason | Meaning |
| --- | --- |
| `authority` | Read access is missing or the requested identity differs. |
| `incomplete` | The host did not establish a complete snapshot. |
| `stale` | The revision differs or the cursor no longer belongs to the current selection. |
| `invalid` | The input has malformed metadata or ambiguous positions. |

An unknown result has no message IDs. Obtain fresh facts before retrying.
A selected page with zero IDs means the authorized selection is empty.

The priority order and typed merge adapt Orca's
[queue comparator](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/messages/message-priority-order.ts#L1-L17)
and [audience iterator](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/messages/role-mailbox-filtered-selection.ts#L83-L118).
The [MIT license](../../licenses/orca-MIT.txt) covers the adapted source.
