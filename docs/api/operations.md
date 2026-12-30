# Review an unknown action

Use `openOperations` with an existing [SQLite host store](sqlite.md). The review queue reads the original outbox. A review never claims work or calls a worker.

## Connect the operator service

Pass the same database connection, scope, and storage options as the host. Keep each operator's permissions and host facts on the server. Recheck them in `current()` on every call.

```js
import { openOperations } from "agentkernel-scheduler/sqlite";

const operations = openOperations(db, scope, {
	store: storeOptions,
	reviewWithinMs: 60_000,
	current: () => ({
		scope,
		operator: operatorSession.id,
		permissions: operatorSession.permissionsFor(scope),
		facts: hostFacts(scope),
	}),
	verify: reference => receiptArchive.readVerified(reference),
});
```

Use the authenticated operator's stable ID. Supply current L2 `@host` facts, including the host instance, generation, policy, roster when required, and clock. Grant `inspect` for scope-wide visibility. Grant `track`, `recover`, `note`, `accept-risk`, and `reconcile` separately. Omit `verify` to disable reconciliation.

1. After fencing the previous executor, call `operations.recover()`. It records interrupted writes as unknown and registers all unknown actions in one transaction.
2. During normal operation, call `operations.track()` in the transaction that records an unknown receipt. This leaves live claims alone.
3. Poll `operations.inspect()` to display open cases. A case with `next: "track"` needs registration. The first registration fixes the deadline. Later scans and reviews preserve it.
4. Alert the operator when `next` becomes `escalate`. The deadline includes the exact millisecond shown in `reviewByMs`. The host owns the polling schedule and alert delivery.

Inspection shows the original endpoint, frozen task, attempt, grant or message when present, and latest review. It omits task inputs and message bodies. Treat IDs as sensitive metadata. Inspection and `history(actionId)` leave the database unchanged and perform no receipt lookup.

## Submit a finding or a verified receipt

Use the cursor from the displayed case. Keep the same request ID when retrying the same command. Give a correction a fresh ID and the newest cursor.

```js
const entry = operations.review({
	id: requestId,
	cursor: selectedCase.cursor,
	kind: "reconcile",
	reference: receiptReference,
});
const history = operations.history(selectedCase.cursor.binding.action);
```

An operator supplies an opaque reference. The trusted verifier reads an authenticated, immutable record by that reference. Keep this synchronous lookup local and read-only. Fetch remote records before opening the write transaction.

The record contains `{ binding, evidence }`. Capture the binding at dispatch. Include `scope`, `generation`, `action`, `target`, original endpoint `instance`, and any `memberGeneration` or `sendGeneration`. Never copy these fields from the review request into the verifier's output.

| Command or verified evidence | Effect |
| --- | --- |
| `note` | Append a reference and a reason of `missing`, `unavailable`, `expired`, or `inconclusive`. |
| `accept-risk` | Record the operator and decision reference. Keep the case and grant open. |
| `unknown` | Record an inconclusive observation. Preserve the original deadline. |
| `accepted` | Record acceptance of the original action. A running turn keeps its grant. A cancellation still needs proof of exit. |
| `rejected` | Require definitive refusal or a durable fence against delayed execution. A rejected start can become eligible for an owner retry. |
| `stopped` | Require confirmed exit for the matching cancellation before releasing its grant. |

A missing archive row cannot establish rejection. Use a note for a failed lookup. Never infer an outcome from a timeout, a matching message body, or an operator's willingness to take risk.

For a [retransmitted message](redelivery.md), the original review deadline survives every send. The case stays visible while a retry is ready or in flight. An expired `redeliveryUntilMs` blocks the retry. It does not settle the previous delivery. Submit an earlier positive receipt against the latest cursor. The audit entry preserves `observedGeneration` and `observedSendGeneration`. A negative or uncertain receipt from an earlier send cannot settle the current send.

The store commits a verified receipt and its audit entry together. Wait for the outer transaction to commit before reporting success. A duplicate request returns its original entry. A changed request under the same operator and ID raises `conflict`. On `stale`, refresh the case. On `denied`, check the live grants. On `evidence`, check the original binding and receipt source.

History covers this scope and its in-place writer transfers. Each entry records the operator, host instance, time, policy, and case version. Applied receipts include the domain decision ID. The review log tracks decisions through this API. Direct host events still use the domain's own receipts.

## Transfer review authority

Before an in-place [upgrade or rollback](migration.md), fence the old executor and call `operations.recover()` under the old writer. This registers any outstanding sends that lack a review record. Do this before taking the cutover watermark. A review queue opened for the first time after migration cannot infer the sender of an unregistered action.

Reopen with the new storage options and current host facts. Fetch a fresh cursor. Its `writerGeneration` identifies the new authority. The binding keeps the generation that dispatched the registered send. Each write, including a note or risk acceptance, uses the store's writer check inside the transaction. If independent writer evidence becomes unavailable, writes fail before the verifier runs.

Back up the complete database, including the review table. A restored domain image in an empty database starts a separate history. It lacks the earlier review records and deadlines.

Call `operations.close()` before closing the host connection. To stop using the queue, keep the audit table and resume the host's normal reconciliation procedure. Pending work remains in the original outbox.
