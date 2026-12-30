# Scoped context and output versions

Use `openContext(db, space, current)` from `agentkernel-scheduler/sqlite` with a host-owned [SQLite connection](sqlite.md). A space combines a roster scope, a kind and an ID. The four kinds are `user`, `team`, `project` and `run`. In a user space only the named user may operate, and every entry stays private. In a run space, source messages must belong to that run.

## Authorize each operation

The synchronous `current()` callback reads trusted host facts inside the transaction. Return the exact space, the authenticated identity, the [live roster](membership.md), the authorized purpose, and `authorized: true`. Never take this evidence from a model or a request body. Keep credentials and sensitive data outside context. The host must use its current authority even if no one has written here since a revocation.

```js
import { openContext } from "agentkernel-scheduler/sqlite";

const space = { scope: "editors", kind: "project", id: "docs" };
const author = openContext(db, space, () => ({
  space, authorized: true, purpose: "work", write: true,
  identity: currentEditor(), roster: currentRoster(),
}));
const file = author.write("diff", 0, {
  kind: "artifact",
  value: { ref: "diff-7", version: "7" },
  visibility: { readers: [reviewer], purposes: ["review"] },
});
const request = { purpose: "review", refs: [file], maxBytes: 4096 };
author.fork("check-7", reviewer, request);
```

Resolve `reviewer` as a full identity including scope, member ID, instance, and generation. Sharing requires the author's current permission to send to the reader and the reader's permission to observe the author. Grant each permitted purpose explicitly. Optional `editors` must be readers with the work purpose and permission to send to the owner. Only the owner can change visibility or remove a key.

Set `write` explicitly for work. Review and handoff require a host-supplied `visible` list of exact version references. Both purposes are read-only. A new instance or generation cannot inherit old access. A successful write advances the minimum accepted roster revision for the entire scope. Stale reads and unauthorized operations throw with code `stale` or `denied`. Record these codes with the operation and authenticated principal in the host audit log. Keep message bodies out of the log.

## Read and update values

`write(key, expected, entry)` returns a reference containing the space, key and revision. Use zero for the first write. Use the current revision for every replacement. The first concurrent writer to commit wins. A later write with the old revision fails with `conflict`. Use [transaction](sqlite.md) to commit several keys with a host change.

`remove(ref)` returns the deletion revision. To recreate the key, the owner must supply this revision. Historical versions remain in the database. Deletion removes the key from the live view and invalidates prior snapshots.

`read(key)` returns the current item or undefined when the key is missing, deleted or outside the visible set. `search(text, limit)` returns references to authorized current items whose canonical JSON values contain the text.

## Select or fork history

`select({ purpose, refs, maxBytes })` validates every requested revision before returning data. Order the references by importance. The store includes the longest leading set of complete items that fits the UTF-8 JSON byte limit. A host-supplied `maxBytes` can lower this limit. `omitted` lists the remaining references. The view preserves exact question and pending message references in `outstanding`. It fails with `budget` if the reference list alone will not fit. Reconcile these references with the authoritative [inbox](inbox.md) before acting. Summaries never settle a question, execute a tool, or supply a named approval.

`fork(id, recipient, selection)` saves an immutable list of authorized versions for a different identity. It copies no subsequent messages or write permissions. Use a new space with an independent work authorization for branch writes.

```js
const review = openContext(db, space, () => ({
  space, authorized: true, purpose: "review", visible: [file], fork: "check-7",
  identity: currentReviewer(), roster: currentRoster(),
}));
const history = review.snapshot("check-7");
```

A fork-bound handle can read only that snapshot. An edit with unchanged visibility leaves the approved historical version readable. A change in the audience or a deletion invalidates it. Live selection always requires the latest revision. The store accepts data and references only. Keep the authority for [named decisions](approval.md) in the approval service. The host classifies and redacts data before writing. An arbitrary string cannot serve as proof of approval here.

## Publish a streamed result

Describe one output by key, expected revision, full source message, part count, and a nonempty map of required fields. The message kind must be `result` or `tool`. Field types are `string`, `number` and `boolean`.

Call `append(output, sequence, text)` for each fragment, starting at one. The [delivery stream](stream.md) buffers gaps and rejects conflicting fragments. `partial(output)` returns the contiguous text and its last sequence to the original producer. No partial value appears in search or a snapshot.

`publish(output, visibility)` requires all parts and a JSON object matching the exact field set and types. It checks the expected revision again before publishing. Missing parts raise `incomplete`. Use a fresh message ID for a correction. Each branch has its own output key, so a rejected branch cannot overwrite a sibling's accepted result. Use `select` with the accepted references to collect the branches.
