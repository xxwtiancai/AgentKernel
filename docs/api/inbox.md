# Read and confirm a recipient's mail

Use `readInbox` from `agentkernel-scheduler/v2` with a committed domain
snapshot and the caller's current [membership](membership.md).
The page follows the order of the existing mail log. Reading the page
never claims an action, delivers a notification, or changes read state.

## Preview and fetch bodies

Authenticate the device. Supply current host facts for each read.
Use the active member instance and generation. The host must have bound
the recipient when it recorded the message.

```js
import { readInbox } from "agentkernel-scheduler/v2";

const snapshot = store.read();
const query = {
  scope: snapshot.graph.scope, revision: snapshot.graph.revision,
  actor: facts.principal, instance: facts.instance,
  generation: facts.memberGeneration, limit: 20,
};
const page = readInbox(snapshot, query, facts);
if (page.kind === "page" && page.hasMore) {
  const more = readInbox(snapshot, { ...query, after: page.next }, facts);
}
```

The default view selects unread mail. Use `view: "unconfirmed"` for
receipt tracking, `"all"` to include read items, or `"quarantined"` to
inspect isolated items. Supply `types` to select notes, questions,
answers, or results by their wire names. A stale cursor or missing
authority yields `unknown`. Restart the query on a fresh authorized
snapshot after a change to the domain, policy, reader, or roster.

A preview omits bodies. For a body query, set `bodies: true`. Supply
`bodyIds` in the **host facts**, restricted to the IDs the caller can
currently read. Never copy that list from request fields. A body query
can search authorized text or references using `contains`. The kernel
does not dereference external content.

```js
const matches = readInbox(snapshot, { ...query, bodies: true, contains: "patch" },
  { ...facts, bodyIds: permittedIds });
```

## Record recipient evidence

Send an `inbox` fact through the same domain writer. Use the revision on
the returned page and a stable event ID. Store the result before acting
on it. If two consumers race on a revision, only the first can change
the receipt. Recheck `outcome` on every attempt.

```js
if (page.kind === "page" && page.items.length) {
  const outcome = store.apply({
    schema: 2, id: eventId, scope: query.scope, actor: facts.principal,
    fact: { kind: "inbox", operation: "confirm", revision: page.revision,
      messages: page.items.map(item => item.id) },
  }, facts).outcome;
}
```

| Operation | Evidence |
| --- | --- |
| `confirm` | The recipient acknowledged the item. The first timestamp is `confirmedAtMs`. |
| `read` | The recipient marked the item as read at `readAtMs`. |
| `quarantine` | Exclude the item from the ordinary pages until restored. |
| `restore` | Clear isolation while preserving the earlier read and confirmation timestamps. |

A batch must use distinct IDs, all addressed to this recipient. A stale
revision or unavailable item leaves the entire batch unchanged. Restore
quarantined mail before reading or confirming it. The original transport
status remains in `delivery`. An inbox confirmation never resolves a
question, grants approval, accepts a task, or reports a result. Isolating
an inbox item does not cancel a host dispatch already in progress.

## Send a note to more than one member

A broadcast uses the same pending mail, delivery receipts and inbox as
single-recipient notes. Give the sender an explicit `send` permission
for each eligible target and target generation. With a current roster,
the sender can submit this fact.

```js
const update = {
  kind: "broadcast", id: "release-72", audience: { kind: "role", role: "reviewer" },
  body: "Build 72 is ready.", freeze: "submit", priority: "high",
};
```

Use `{ kind: "team" }` for all eligible team members or
`{ kind: "members", members: ["a", "b"] }` for an explicit list.
The sender, other scopes, hidden members and unauthorized recipients
are excluded. The `submit` option fixes the audience with the command.
The `delivery` option waits for a tick with a usable queue or steer
route before fixing all eligible identities, including offline recipients.
An empty audience is recorded as an empty list. A retry never expands a
frozen list. Revoking the sender or replacing a recipient suppresses
unclaimed copies and blocks body access.

Set `order: "priority"` in `readInbox` to choose urgent, high, then
normal priority for a bounded page. Within a page the result keeps
arrival order. This changes the page selection only. The default is FIFO.
