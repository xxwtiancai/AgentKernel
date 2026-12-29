# A SQLite host for AgentKernel

Run the example from the repository root with Node.js 24. It uses
[node:sqlite](https://nodejs.org/download/release/v24.12.0/docs/api/sqlite.html)
and the package's public coordination entry point.

```sh
node --test examples/sqlite/*.test.mjs
```

[The tests](host.test.mjs) open two connections to a temporary database,
reopen it at delivery boundaries and use synthetic provider receipts. No model
credentials, network calls or installed agents are needed.

[The host](host.mjs) stores one snapshot per scope. Its `pending` list is the
outbox. Each event commits its receipt, grants and actions in a single SQLite
transaction. On a revision conflict, read the current snapshot and reconsider
the event. An identical retry returns the original revision without dispatching
anything. Reusing its key for different content fails.

Call the provider only after `claim` succeeds. If the dispatcher dies after a
claim, first establish that it is gone. Submit `unknown` for the original
action, then use the provider's own evidence to resolve it. A timeout alone
cannot establish that it is safe to start again. A committed claim also cannot
revoke an external call that has already left the host.

This example assumes authenticated, authorized JSON events, trusted synchronous
context and authorization callbacks, and opaque references in place of private
payloads. A production host must retain deduplication records for its retry
window and recheck resource ownership before execution. The tests simulate
process loss by closing connections between transactions. They do not test
power loss or guarantee exactly-once effects at a provider.
