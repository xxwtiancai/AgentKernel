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
4. Cancel through the original task owner and withdraw its saved native
   message before allowing a held prefix to resume. If a dispatch already
   owns the item, preserve its identity and reconcile it first.

## What the job measures

The receiver is a separate local file-writing process. Each invocation
appends a durable record with the actual submitted IDs and a digest of
the input. The test caller supplies the account and Stop event directly
at the queue boundary. No provider or model is contacted.

- HP17 exercises interruption with an intent awaiting admission, with a
  saved and held message, and after the receiver writes but the native
  receipt fails. One child prepares independent database files for these
  states. After the child confirms all boundaries and receives SIGKILL, a
  new process opens each file. The supervisor verifies the exit signal.
- P.X03 holds two ordinary posts around a cancelled assignment. Withdrawal
  and manual promotion must preserve the two remaining posts in order.
  Withdrawal during dispatch must report that dispatch already started.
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
This A1 control applies to the receipt-loss case only. A successful
recovery in both corrected paths supports parity for that case.

This slice does not establish overall A1 cost, platform-wide reliability
or takeover. It does not verify the daemon's user authorization,
automatic reactivation on a new prompt, successful model calls, complex
batches, real editing clients, or the complete seven-point host matrix.
Those remain separate obligations. The time files cover both child
processes. The JSON timing and RSS cover only the restart process.
