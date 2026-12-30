# Reconcile a message after a lost acknowledgment

Use this procedure with the [v2 domain](v2.md) and its committed outbox.
A transport retry keeps the delivery's `action.id`. It increments the
`sendGeneration` on the action. The first managed send uses generation 1.
The recipient deduplicates business effects by the stable action ID.

## Before sending

1. Claim the ready delivery through the host transaction. Keep both
   `id` and `sendGeneration` from the returned action. Keep the original
   target instance, input and ownership evidence with the claim.
2. Check the current permit, recipient instance and deadline at the
   execution endpoint. An expired lease cannot prove that a previous
   sender has stopped.
3. If the transport loses the response, submit an `unknown` receipt that
   identifies that send. Reconcile the original action. A failed lookup
   or an empty history is insufficient evidence of non-delivery.

A host may authorize a retransmission when the receiver still guarantees
deduplication for that exact effect, destination and payload. Submit a
fresh authenticated event with this fact.

```js
const retry = { kind: "redeliver", action: first.id, validUntilMs };
```

Claim the returned action again. The store checks the deadline at claim
time. Keep the current send generation out of the downstream idempotency
key. Freeze the delivery if the endpoint cannot prevent a delayed write
from a retired sender after its guarantee expires.

## Record evidence

Send a fresh receipt event for each transport observation. Capture the
generation from the actual claim when the send starts. Reading it from
the current outbox when a delayed callback arrives could give the callback
a newer sender's authority.

```js
const receipt = {
  kind: "receipt",
  action: claim.id,
  sendGeneration: claim.sendGeneration,
  evidence: "accepted",
};
```

After a retransmission, negative or uncertain evidence from a previous
generation leaves the pending action untouched. A missing generation
identifies the first send for compatibility. A future generation is
stale. Positive evidence from a previous send can still confirm the
same effect, including after the deduplication deadline. Only use
`accepted` with independently verified receiver evidence. This confirms
delivery alone. It cannot stand in for reading or completing the task.

The original v1 `plan` entry retains its existing receipt shape. A host
upgrading a database with unversioned retransmissions must first drain or
reconcile those sends and fence old writers. The generation records
transport attempts. It does not supply a remote execution fence.
