# Transfer a paired session to one writer

Use `openHandover` from `agentkernel-scheduler/sqlite` on the host that owns the session. Both endpoints submit requests to this host. The host serializes writes in one local SQLite database. A transfer needs no new service.

## Establish authority

1. Retain the [original remote operation](placement.md) and its independently verified receiver task ID. Keep this pair unchanged across moves. Reserve each original and resumed session ID within one scope.
2. Supply `current()` from the authenticated host. Bind its permissions to the exact origin, endpoint, native session, connection generation and action. Include the approved move for any transfer call. Use independent facts when checking a received packet.
3. Set `authoritative` only while this host owns the sole writable database. If the host loses contact with its authority, reject writes at both endpoints. Before a database restore, fence all previous writers and verify the latest committed position independently. An isolated copy cannot prove ownership.
4. Call `register()` on the original receiver. For each command, pass the current writer epoch and a stable ID to `write`. A retry with identical content returns `duplicate`. A different value for the same ID conflicts even after a move.

```js
import { openHandover } from "agentkernel-scheduler/sqlite";

const owner = openHandover(db, { operation, remoteTask }, currentSource);
owner.register();
const state = owner.inspect();
if (state.kind === "active") {
	owner.write(state.epoch, { id: message.id, value: message.text }, (entry, writer) => {
		queue.run(writer.session, entry.id, entry.value);
		return true;
	});
}
```

Give the driver an idle connection. Use synchronous callbacks and write only through this same connection. A callback must return `true` after recording its work. A refusal, an exception or a change of authority rolls the transaction back. Queue external effects with their original operation IDs. Recheck ownership and fencing at the consuming endpoint. A committed queue entry alone cannot prove that a process executed a command.

## Import the session

1. Choose the destination with [selectEnvironment](placement.md) and verify the native session and connection. Assign a stable move ID. Include the source, destination and current epoch in the approved move.
2. Call `prepare(move)`. This freezes new commands and fixes the last sequence. Repeat the same request to recover the ticket. The authorized destination can also call `inspect()` while the transfer is pending.
3. Export committed entries in sequence. The destination validates the full ticket, sequence, ID and value against the authoritative journal. Stage only the authorized session history, with a separate staging area for each ticket. Keep the original effect queue out of the import handler.
4. Before activation, verify that the old executor can no longer write. Require a successful workspace read and confirmed subscription on the destination connection. Only then supply `sourceFenced`, `workspaceRead` and `subscriptionConfirmed` in the host facts.
5. Commit the switch and native routing record together. Use the returned epoch on all future commands.

```js
const next = openHandover(db, { operation, remoteTask }, currentDestination);
const ticket = owner.prepare(move);
const area = JSON.stringify([operation.scope, operation.session, ticket.id]);
for (let n = next.position(ticket) + 1; n <= ticket.through; n++) {
	const packet = owner.export(ticket, n);
	next.stage(packet, entry => {
		staging.run(area, entry.sequence, entry.id, entry.value);
		return true;
	});
}
const receipt = next.activate(ticket, writer => {
	switchSession.run(writer.session, area);
	return true;
});
```

## Recover a transfer

If a packet fails, correct its transport or staging error and resume at `position(ticket) + 1`. A missing sequence prevents activation. The [stream cursor](stream.md) advances in the same transaction as each staged entry.

If the activation response is lost, repeat `activate` with the same ticket. The receipt survives process death. A replay skips the callback. A receipt describes a past decision. Use `inspect()` for the current writer.

The authorized source may withdraw a pending transfer with `withdraw(ticket)`. Withdrawal races activation in the same database. Only one can commit. Both advance the epoch, so delayed commands from the previous epoch fail. A withdrawn request ID cannot recover another ticket.

## Clear a withdrawn transfer

Once the destination stages an entry, withdrawal keeps its session ID reserved. Verify the withdrawal and authorize cleanup of that exact ticket. The destination must supply `cleanupApproved: true` in its current host facts. Call `next.cleanup(ticket, clear)` on the destination handle. In `clear`, delete only the ticket's staging rows on the same connection. Include the original scope, original session, and move ID in the storage key. Return `true` after confirming that no rows remain for the ticket.

The deletion and release commit together. A failed cleanup preserves the reservation. A replay returns `duplicate` without touching the next owner's rows. If you upgrade a journal without cleanup receipts, verify cleanup for any withdrawn transfer with a nonempty source log. Fence earlier drivers before using this journal.

## Reconnect a paired instance

For a connection change on the same paired instance, approve a move to a strictly newer connection generation. A reinstalled instance or a new pairing requires a newly authorized session ID.

The journal covers entries accepted by `write`. The host supplies its native storage, the authority for account and device revocation, and the evidence for old executor termination. This procedure does not migrate an entire host domain. See [SQLite migration](migration.md) for domain snapshots.
