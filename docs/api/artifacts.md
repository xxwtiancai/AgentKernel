# Versioned attachments

Use `openArtifacts` and `openArtifactReceiver` from `agentkernel-scheduler/artifacts` on Node 24. The host owns both SQLite connections. The sender and receiver can use separate databases and filesystems. Neither side resolves a filename supplied by its peer.

## Publish and authorize

An immutable reference binds the owner, scope, task, attempt, source revision, version, media type, size, SHA-256 and expiry. Versions start at 1 and increment by one per artifact ID. Republishing the current version with the same bytes and origin returns the same reference. A changed origin or payload requires a new version. Advancing the version makes existing grants stale, even when the bytes match.

Use the live host identity and permissions in the access callback. The scope, instance and generation identify each actor. The host classifies the media type and checks payload policy before publication. Grant IDs and upload handles alone convey no authority.

```js
import { openArtifacts, openArtifactReceiver } from "agentkernel-scheduler/artifacts";

const source = openArtifacts(sourceDb, scope, authorAccess);
const ref = source.publish({
  id: "test-report",
  version: 1,
  source: { run, task, attempt, revision },
  mediaType: "text/plain",
  expiresAtMs: expiry,
}, reportBytes);
const route = { destination: reviewer, purpose: "inspect", mode: "upload" };
const ticket = source.grant("send-report", ref, route, expiry);
const inbox = openArtifactReceiver(targetDb, scope, () => {
  source.check(ticket);
  return { ...reviewerAccess(), grant: ticket };
});
const result = await source.deliver(ticket, inbox);
if (result.status === "accepted") {
  const report = inbox.fetch(ticket, result.receipt.handle);
}
```

The callbacks `authorAccess()` and `reviewerAccess()` return trusted `ArtifactAccess` records. Both must authorize the same route and media type. Use a monotonic authority clock for `nowMs`. The receiver must obtain the current grant independently of its data input. The example uses a direct call to `source.check`. A remote receiver needs its own authenticated authorization channel.

`maxBytes` limits a single object. `maxTotalBytes` limits all stored payloads in the scope on each side, including previous versions. A replay of a stored transfer consumes no extra quota. The host owns retention and at-rest protection. A grant expires no later than its referenced version. `source.revoke(ticket)` blocks subsequent checks. Expiration and revocation do not delete retained data or recall bytes already used.

## Transfer and reconcile

Commit the source grant before calling `deliver`. The sender persists its claim before handing bytes to the receiver. The receiver checks size and digest before storage and rechecks stored bytes on inspection. Receipts contain a transfer ID, grant digest, payload digest, length and opaque handle. Keep payloads, local paths and credentials out of metadata and logs.

An `ArtifactPort` implements two operations. `accept` durably stores the bytes, deduplicates by grant ID and returns its receipt. `inspect` reads the durable receipt. An adapter must authenticate the destination and transmit the exact grant. After a send the two receipts must agree. Never expose the result of a nested receiver transaction to a remote peer before the outer transaction commits.

If the connection fails or receipts disagree, `deliver` returns `{ status: "unknown" }`. Repeating it checks the original receiver without an additional upload. An empty query cannot by itself authorize a retry. The trusted host can provide `verifyNonexecution(grant)` in its access callback after fencing the prior sender and confirming that the receiver never committed. Only then can `source.retryUnsent(ticket)` release that claim. A new attempt still uses the original grant ID.

## Consume the received version

`inbox.use(ticket, consume)` rechecks current permissions and exposes only the agreed transport.

- `bytes` supplies an independent byte array.
- `upload` supplies a receiver-local handle. Resolve it with `inbox.fetch(ticket, handle)` under the same live authority.
- `file` needs a private receiver-owned directory passed as the fourth argument to `openArtifactReceiver`. Each call creates and verifies a fresh owner-only file. Use it only during the callback. The receiver removes that instance when the callback finishes and refuses to delete a replacement.

The file mode assumes a trusted local POSIX filesystem and a directory protected against other writers. If a process dies during temporary materialization, the host must inspect the private directory before reclamation. The durable copy remains in the receiver database. This module covers immutable artifacts and receipts. It does not implement directory synchronization, content screening or a live storage vendor API.
