# Reconnecting to a remote operation

Use `openRemoteInbox(db, target, current)` from `agentkernel-scheduler/sqlite` in the paired receiver. The host supplies a SQLite connection, the independently paired environment and a callback that authenticates the operation on the current connection. Never derive authority by copying a model request. See [placement and reconciliation](placement.md).

The caller records `trackRemote(operation)` before sending the input. Use a stable request ID and the SHA-256 digest of the actual input bytes. This receiver stores the submitted binary payload and the final output in SQLite. Pass a versioned reference for a large or sensitive artifact.

1. On the receiver call `inbox.accept(operation, bytes)`. A duplicate returns the same receiver task. Rebinding that request within the same scope and principal to another payload or instance fails.
2. Once the outer transaction commits, call `const work = inbox.claim(operation)` even for duplicate deliveries. An interruption may have left a receipt without a claim. Only the first claim can obtain the input. A prior claim blocks another execution even if the worker disappears. Pass the authenticated connection generation as the last argument to `accept`, `claim` and `inspect` when transporting a request across a connection boundary.
3. Keep the returned claim in the trusted executor. Call `work.started()` after confirming the worker started. Call `work.complete(output)` with the verified result. The same bytes can be acknowledged again. A contradictory result is rejected. Only the task, key and input survive a structured clone of the claim.
4. On a lost response, reconnect using a higher connection generation and call `inbox.inspect(operation)`. Pass its observation to `reconcileRemote` on the caller. The stored output and its digest accompany confirmed completion. An unconfirmed attempt stays unknown. Missing observations do not permit a second execution.

An authorized lookup before delivery records the operation binding, connection generation and observation sequence without creating a task. A newer connection advances that sequence even when the task is still missing. This rejects a delayed submit from the old connection. The first verified task ID stays bound through incomplete and missing observations. A different task ID produces a conflict.

The new connection can observe a verified running worker. It cannot take over the claim. Ordinary calls through the old connection now fail, including `inbox.started(operation, task)` and `inbox.complete(operation, task, output)`. The original worker can still confirm its start and publish its result through its retained claim. Both calls recheck the host's live authorization for the original operation and pair. The host must signal revoked permission through `current()` and enforce actual worker fencing. An authenticated inspection with `writerFenced: true` durably blocks an unfinished claim even if the old process still sees its previous grant.

The [separate hosted workers](../../tests/remote/README.md) exercise covers asynchronous file transfer. The [SSH exercise](ssh.md) uses isolated loopback on a single hosted runner.
