# Reconnecting to a remote operation

Use `openRemoteInbox(db, target, current)` from `agentkernel-scheduler/sqlite` in the paired receiver. The host supplies a SQLite connection, the independently paired environment and a callback that authenticates the operation on the current connection. Never derive authority by copying a model request. See [placement and reconciliation](placement.md).

The caller records `trackRemote(operation)` before sending the input. Use a stable request ID and the SHA-256 digest of the actual input bytes. This receiver stores the submitted binary payload and the final output in SQLite. Pass a versioned reference for a large or sensitive artifact.

1. On the receiver call `inbox.accept(operation, bytes)`. A duplicate returns the same receiver task. Rebinding that request within the same scope and principal to another payload or instance fails.
2. Once the outer transaction commits, `inbox.claim(operation)` gives a single executor the input bytes. If another executor already claimed it, this call returns undefined. The claim alone cannot confirm that the external job started.
3. After checking a live executor, call `inbox.started(operation, task)`. For a verified successful result, call `inbox.complete(operation, task, output)`. The same bytes can be acknowledged again. A contradictory result is rejected.
4. On a lost response, reconnect using a higher connection generation and call `inbox.inspect(operation)`. Pass its observation to `reconcileRemote` on the caller. The stored output and its digest accompany confirmed completion. An unconfirmed attempt stays unknown. Missing observations do not permit a second execution. The previous connection can no longer write after a newer one has attached.

The host transports the request, pairs each instance and fences writers. The [separate hosted workers](../../tests/remote/README.md) exercise covers asynchronous file transfer. Live SSH and third-party service interoperability require separate tests.
