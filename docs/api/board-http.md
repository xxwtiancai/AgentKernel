# Host an issue board over HTTP

Use `agentkernel-scheduler/board-http` when the tracker, its status table, and the [SQLite board](board.md) share one database. The handler accepts a Fetch `Request` and returns a `Response`. Mount it on your existing HTTP server. Use HTTPS outside loopback. The package starts no listener.

## Bind the service to one source

Register the [workflow definitions](flows.md) in the same project before accepting claims. Supply the project and the tracker's stable source ID at startup.

```js
import { createBoardHandler } from "agentkernel-scheduler/board-http";

export function issueHandler(db, authenticate) {
  const insert = db.prepare(
    "INSERT INTO issue_status(effect, item, revision, head, kind) VALUES(?,?,?,?,?)",
  );
  return createBoardHandler(db, {
    scope: "docs",
    source: "tracker/7",
    authorize({ authorization, operation, item }) {
      return authenticate(authorization, operation, item);
    },
    onPublish(write) {
      insert.run(write.id, write.item, write.revision, write.head, write.kind);
      return true;
    },
  });
}
```

The host owns the connection and the `issue_status` table. Make `effect` its unique key. All callbacks run synchronously inside the same SQLite transaction. Use `onClaim(run, flow, actor)` to record a job and `onPublish(write, actor)` to update the local tracker. Return true to accept a callback. Returning false or throwing rolls back the transaction. Keep network sends outside these callbacks.

`authorize` receives the live Authorization header, operation, and item. It must return a verified [board actor](board.md) for that operation or leave the request unauthorized. Check account revocation and item access on every call, including replays. Verify webhook signatures at your own ingress. The event body cannot establish a principal or grant permissions.

Use a read-only `authorize` callback. The server calls it again after a successful `onClaim` or `onPublish`. If the caller loses permission or changes instance or generation, the server rolls back the job or status update and its receipt.

For a [protected project](board.md#protect-a-project-against-stale-restores), pass the same `authority` callback to `createBoardHandler`, `openBoard`, and `openFlows`. Writer checks cover cached results, including a claim that returned null. Persist the committed workflow watermark outside the backup before forwarding an effect or returning a successful response. After a writer transfer, recreate the handler with current authority. The original caller can still retrieve a committed receipt.

## Send and consume work

```js
import { openBoardClient } from "agentkernel-scheduler/board-http";

export function connect(endpoint, authorization) {
  return openBoardClient({ endpoint, authorization, timeoutMs: 10000 });
}
```

Pass an origin without a path. `authorization({ operation, item })` supplies the complete header value for each request. Use distinct identities for managing issues, claiming jobs, reading the board, and publishing statuses.

1. Call `apply(event)` with a stable event ID. Retries and duplicate ingress use the board's source binding.
2. Call `claim(item, key)` with a new key for each scheduling attempt. Reusing that key returns the original run or null. Only the first commit invokes the host's job callback.
3. Run the registered steps through `openFlows` using the committed job ID. A claim receipt alone never authorizes a second execution.
4. Call `finish(item, run.id)` after the workflow settles. A comment that arrived during execution creates a continuation in the same session. Use a fresh claim key to process the additional input.
5. When the board is done, the trusted local publisher calls `board.take(item, actor)` on the shared database. Keep that exact intent until settlement. Call `publish(write)` with the same writer identity.

A successful publication returns `{ kind: "accepted", write }`. The handler commits the board acknowledgement, local status change, and durable receipt together. A stale attempt cannot publish against a changed head or issue revision. A `merge_ready` status is an observation. This endpoint never merges a pull request.

If the response is lost, `publish` returns `{ kind: "unknown", item, id }`. Reconnect with the original writer instance and generation. Call `receipt(item, id)`. A matching receipt establishes the commit. A null receipt alone gives no proof that an earlier request stopped. Repeating the same write at this service returns the original receipt or processes the outstanding intent once. A changed write under the same key fails. Do not send the same intent to a second status sink.

## Wire version 1

Use `POST /v1/board/<operation>` with Authorization and `application/json`. The client rejects redirects. The request and client response limits are 1 MiB each.

| Operation | Body fields | Permission |
| --- | --- | --- |
| `apply` | `item`, `event` | The event's board permission |
| `read` | `item` | `read` |
| `claim` | `item`, `key` | `claim` |
| `finish` | `item`, `run` | `claim` or independently verified retirement |
| `publish` | `item`, `write` | `write` |
| `receipt` | `item`, `id` | `write` and the original writer binding |

Success returns HTTP 200 with `version: 1`, `operation`, and `result`. Reads expose the publication only while its completed run is current. Errors return the wire version and a short `error` code. A rejected host callback returns HTTP 409 with `refused`. Recheck the host state before another attempt.

This contract covers a managed, first-party issue service. Third-party trackers require their own authentication, conditional updates, and receipt verification.
