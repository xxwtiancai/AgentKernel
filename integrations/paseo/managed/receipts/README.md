# Recovering a queued Paseo start

The [G2a job](../../../../.github/workflows/paseo-receipts.yml) runs the actual
[Paseo delivery queue](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/agent-messages/delivery.ts#L944-L986)
and [message receipt service](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/message-receipts/index.ts)
from the pinned host checkout. Both use a file-backed daemon database.
The [installed G1R package](../../../../docs/api/sqlite.md) stores the managed
intent in another file. The bridge never writes Paseo's tables.

## Where ownership changes

[The binding](bridge.mjs) handles one plain-text start at a time. It derives
a stable native message ID from the original action. The host must reserve
the managed ID prefix and supply authenticated per-call facts and a trusted
account resolver. Pass only an operation the host authorized to the queue.
An ID is not a credential.

## Keep native chat and managed work separate

Apply [groups.patch](groups.patch) from the root of the pinned Paseo
checkout. The new queue callback uses Paseo's existing single-entry
dispatch branch. The websocket server opts in only the agent selected by
`AK_REVIEW_AGENT`, and only IDs matching `^ak2-[a-f0-9]{64}$`. Leave the
variable unset to keep all native grouping. Account verification and
receipt ownership remain mandatory on each protected dispatch. Preserve
the original dispatch function for ordinary batches of any size.

1. Submit through the host's original receipt service and queue. Preserve
   the native message ID, account and request fingerprint across restart.
   A held record still belongs to Paseo. The pending action remains
   unclaimed while queued.
2. At final dispatch, check the original recipient, authenticated account,
   message ID, and exact normalized input. Claim the current grant before
   handing work to the receiver. A stale or mixed batch cannot run through
   this entry. Keep unrelated user posts on their native path.
3. Let the native receipt write run first. A failed write leaves the
   action uncertain even if the queue subsequently removes the message.
   An empty queue cannot authorize another send. Only pass independently
   verified receiver evidence to `confirm`. A confirmed delivery leaves
   the task active. A separate report must still provide its result.
4. Keep the `cancellation` value from `submission(actionId)` with the
   original operation. Call `cancelQueued(delivery, cancellation, authority)`
   with the authenticated task owner's current facts and the authorized
   queue. The bridge commits the stop before withdrawing the native
   message. On interruption, repeat the same cancellation before you
   resume the held queue. The native command may return `not_found` after
   a successful withdrawal. If the item is already dispatching, preserve
   its identity and reconcile it first.

## What the job measures

The receiver is a separate file-writing process on the runner. Each
invocation generates a fresh ID and records the submitted IDs and input
digest. The test supplies the accounts and Stop event at the queue
boundary. No provider or model is contacted.

- HP15 uses [two assignments to one worker](handoff.mjs). The owner
  transfers the first to a lead after both deliveries. In a second
  trace the lead also requests cancellation. The child exits before
  confirmation. On restart, the test resubmits both original requests
  and processes the receiver records in reverse order. It compares
  read-only decisions with [stored reports](../reports.mjs). Each
  accepted result travels through the native queue to its current
  owner. Old control cannot cancel a transferred task. A late result
  during uncertain cancellation stays in history with its grant held.
  The callbacks are synthetic. This trace checks the real queue and
  receipt boundary. It cannot establish provider tool provenance.
- HP15 also exercises a [busy queue](groups.mjs) on each side of the
  shared host patch. Both recipients retain six stored inputs until a
  turn ends. The unmodified host bundles two managed assignments into
  the same call as ordinary chat. The patched host must send four calls
  to the designated recipient in order, with one call per assignment.
  The other recipient must still get a single call. The [judge](groups-judge.mjs)
  checks the independent receiver's exact prompt, authors, account,
  permission intersection and message order. The busy signal and account
  lookup are supplied by the fixture. This comparison covers only the
  host change shared by the strengthened native and managed paths.
  Count both changed host files in both integrations. Each run retains
  patch line counts in `groups-changes.tsv`, plus separate group timing,
  receiver records and verdicts under each repetition.
- HP17 exercises interruption with an intent awaiting admission, with a
  saved and held message, and after the receiver writes but the native
  receipt fails. One child prepares independent database files for these
  states. After the child confirms all boundaries and receives SIGKILL, a
  new process opens each file. The supervisor verifies the exit signal.
- P.X03 compares manual promotion with a new user message after restart.
  In each case the two legitimate posts retain their order. The cancelled
  assignment must never reach the receiver. The second trace runs
  [Paseo's edit command](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/app/src/composer/queue/actions.ts#L14-L41)
  and its provider-switch mapper from the verified source. The command
  restores a queued post. When dispatch has started, the host rejects
  withdrawal, the command signals the conflict, and the draft stays intact.
  The test supplies a direct queue binding and an in-memory draft.
- P.X04 uses a temporary SQLite trigger to reject only the completion
  write. The native caller repeats the same request on reopen. The managed
  caller checks the same operation first. The judge counts actual receiver
  writes, validates stale-proof rejection and checks completed and pending
  receipt retention at the 14-day cutoff.

The unmodified queue with a resubmitting caller is A0. A second caller
uses Paseo's existing `MessageReceipts.send` and its `beforeDispatch`
callback to persist a pending record immediately before the local write.
For this injected failure the completed receipt is lost, but the native
pending record should block a duplicate. The native caller verifies the
receiver's record and completes the existing receipt before retrying.
This pending record applies to the receipt-loss case only. A successful
recovery in both corrected paths supports parity for that case.

The unmodified queue provides delivery receipts. It has no ownership
transfer for a business task. For HP15 the native control checks
resubmission only. The second caller persists the new recipient and
stop flag in the operation checkpoint. Both this caller and the
managed caller submit each valid notification twice with its original
key. The judge compares completed native receipts with receiver files
saved before and after restart. It checks three repetitions per caller
in separate homes and databases. Each repetition interrupts one child
with several independent database files. The supervisor keeps results
under `round-1`, `round-2`, and `round-3`.

This slice does not establish overall A1 cost, platform-wide reliability
or takeover. It does not verify the daemon's user authorization,
successful model calls, live multi-user authentication, the rendered editor,
or the complete seven-point host matrix.
Those remain separate obligations. The time files cover both child
processes. The JSON timing and RSS cover only the restart process.
