# Native Paseo review pair

This A1 adapter covers [G2 step 6](../../../../docs/roadmap/test-spec-agentkernel-v2.md#live) on Paseo 0.23.1. It adds a small SQLite ledger to native messages. It has no AgentKernel imports. Count the adapter, its host wiring and required configuration as A1 production code. Keep A0 observations separate.

## Trusted inputs

Use `openNative(file, scope)` inside the trusted host. Supply a private file outside the model worktree. Use one stable scope per isolated pair. Reopen the same file and scope after restart. `close()` closes this handle.

For each device operation, read `account` from the live authenticated connection's `getAccessStatus().currentAccount`. The adapter expects a non-service account with `workspace.write`. Reject stale connections at the host boundary. Never fill an account, successor, sender or client observation from model text or an RPC payload. Paseo 0.22.4 owner IPC does not provide these account semantics.

## Operations

1. `register(account, tickets)` atomically records both tickets before either send. Each has `{ task, messageId, agent, instance, body, artifact }`. Use distinct task IDs, native message IDs and artifact bytes as `Uint8Array`. Both tickets target the same reviewer instance. The trusted application may set `successor` to a preauthorized account ID on the transferable ticket.
2. `claim(account, ticket)` reserves that message once. On `"applied"`, send its exact body and message ID on the authenticated native queue. On `"duplicate"`, check native delivery evidence. Never send again on the strength of a missing receipt. An interrupted send remains in flight until verified.
3. `capture(ticket, identity, output, sender)` accepts only host observations. Reread the actual artifact. Pass the verified Claude Code identity produced by the paired controller, the exact reply and the observed `ak:sender` frame. The identity has a numeric `pid` and SHA-256 digest fields `session`, `turn`, `item`, `assistant`, `message`, `input` and `output`. Check the provider frames and independent model meter before this call. Both requests use the same process and session with distinct turns, items and assistant receipts. Capture leaves the result unavailable to devices.
4. `collect(account, messageId)` settles the captured reply and creates one notification atomically. Exercise the second ticket first. Transfer the first ticket with `handoff(account, task, 0)`. Only its original owner can perform this transfer. The preauthorized successor then collects it. The original sender evidence remains valid.
5. `inspect(account, messageId)` returns the task, owner, epoch, artifact digest and status. The status moves through `queued`, `inflight`, `captured`, `pending`, `claimed` and `accepted`. Settlement adds `result` and `notification`. Completed results remain queryable after acknowledgment.
6. `next(account)` returns `{ id, task, body }` in settlement order or `null`. Save the receipt durably on the recipient device, deduplicated by ID. Then call `ack(account, id)`. An interrupted delivery returns the same item on reconnect.

Successful mutations return `"applied"`. Identical replays return `"duplicate"` when still authorized. A handoff revokes the original owner's authority immediately. Refused reviews throw with code `REVIEW_REFUSED`.

The contract tests use synthetic observations. Real-client evidence requires separate Actions runs with fresh submissions, external receiver records, a no-fault control and a process interruption after settlement but before notification.
