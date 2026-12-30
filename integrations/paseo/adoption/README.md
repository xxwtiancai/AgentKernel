# Switching delegated reviews in Paseo

This slice covers HP13–HP15 and M19.1, M19.4 and M19.5 at a private review queue. It uses the [G2 review channel](../managed/review/README.md) unchanged. The host application owns the mode and its generation. Only its designated reviewer agent participates. Paseo still authenticates the devices, enqueues messages, retains message receipts and authorizes the actual recipient. The sample executor is a separate process that reads an immutable document and reports duplicate lines. It makes no inference request.

## Reproduce the installation

[The Actions job](../../../.github/workflows/paseo-adoption.yml) builds scheduler `0.2.0-g5.15` from `810b835e5de3c00b555e66cdce1ff56e5c55d2c2`. The installation SHA-256 is `867a99060f34d47ac3a0126ae11564c686e5a2de98a47abfe78531498d557623`. The review plugin SHA-256 is `5cfeb20c1b5d56878cda8628be54634af5a4a907d2c79f14e68294c64368962a`.

[run.sh](run.sh) uses [Paseo 45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c). It checks the upstream Apache-2.0 license, the original queue, session and dispatch sources before applying the [grouping patch](../managed/receipts/groups.patch), [G2 gateway](../managed/review/attach-gateway.mjs) and [private queue binding](attach.mjs). Keep Paseo's license with its source. The existing pinned Codex CLI provisions the workspace. The private agent routes only to the document worker. The test environment admits loopback traffic only.

The host sets `AK_REVIEW_AGENT` to the reserved agent ID and `AK_REVIEW_INSTANCE` to the execution instance. Keep both stable across recovery. Never assign this queue to an existing conversation. The administrator installs the verified plugin, activates its installation and reads `review.scope`. Open [the adapter](adopt.mjs) with that scope and the plugin's private directory. Account arguments must come from a fresh authenticated session. No external command may supply an account, an alternate agent, a grant or a report.

## Select the authority

The initial policy is `native`, generation zero. The trusted host calls `switchMode(expectedGeneration, nextMode)` once per transition. Stale transitions fail. The mode and the original actor, reviewer, question, document and message bindings survive reopening.

- In `native`, the application owns the gate and the report ledger. The caller uses the original client queue command.
- In `shadow`, the same operation remains native. A pure decision on an ephemeral domain checks waiting and ready states. The test compares the entire managed domain before and after, plus actual queue sequence advancement.
- In `managed`, the installed SDK owns the question gate and issues the attempted action. Only the assigned account can answer through `review.control`. The verified dispatcher claims the grant at Paseo admission. The trusted receiver's invocation, original bytes, instance, attempt and grant bind the captured result. Collection and notification use the original authenticated plugin RPCs.

The delivery switch has its own generation and position. `switchDelivery(expected, mode)` chooses who routes the notice for a named review question. One immutable `step` input identifies the waiting gate, an independent ready document and the reviewer's availability. The gate is a prerequisite with its own question ID. Its private queue notice does not create an execution attempt. Queueing the notice and deciding the launch share the application transaction. Only the signed-in reviewer can read and acknowledge the notice. A held endpoint delays the notice while the other document can start. The original user still answers the gate through the authority selected when the task was registered.

Unanswered, unsubmitted or uncertain starts prevent a switch. A captured result belongs to its original authority. New operations can use the restored native path while that result is waiting for its owner. Complete collection, read the result and acknowledge the original notification before removing the adapter. An explicit false return from the native admission callback records the exact refused message, application generation and claim. A managed refusal also requires the matching kernel attempt to have ended without a grant. An exception, an interrupted callback or an uncertain write remains frozen for reconciliation. Disabling the selector does not authorize replay or discard.

## Capture and receipt identity

In the managed branch, the document worker obtains a seven-field binding when it enters the write phase. The operation is the original Paseo message ID. The attempt binds the task, kernel attempt and physical invocation. The grant binds the kernel grant and the application's claim. The remaining fields identify the installation, reviewer instance, policy generation and document digest. The host reconstructs these values from its own records and rechecks the account after the worker exits.

The installed `assessReport` classifies the capture before it can insert a review. Only `apply` can write. A matching repeat returns `duplicate`. Changed content returns `conflict`. A changed current or prior binding returns `stale`. Missing authority evidence returns `unknown`, and a disallowed caller gets `denied` before any receipt content is considered.

The patched session also checks managed `review.ack` requests. The client returns the observed task, binding, notification ID and body. The server verifies them against the private delivery and forwards only the ID to the original plugin. For an ID-only acknowledgment it resolves the previous binding from the account's durable record. The plugin remains responsible for the final authenticated write. The native and shadow paths keep their original receipt authority.

## Scope of the evidence

The isolated job checks the judge against corrupt observations first. It then runs one control and three independent interruptions after the external receiver has written and before the owner collects. Each run suspends an application worker after it commits a claim. The administrator revokes the sender's actual account permission and invalidates the claim before native admission. The resumed worker attempts the same file-writing endpoint and must fail. A fresh permission and claim allow the replacement to proceed. Late negative and positive operations cannot alter it. Once admission could have started, revocation of the pre-admission claim is forbidden. The receiver itself checks the active claim in SQLite before writing.

The independent logs contain receiver writes, delivered questions and result receipts. The test also compares IDs, grants, actions, watermarks, domain snapshots and database bytes for a shadow-only preview. The live trial enables task readiness and question delivery separately, checks mixed user identities, repeated or conflicting answers, switched-off collection, revoked permissions and the native queue sequence.

The native arm includes the application's minimal question and report bookkeeping. No cost claim follows. The binding uses the pinned review plugin's private SQLite envelope and must be rechecked before either dependency is upgraded. A crash in the gap between an external write and capture still requires reconciliation. This job cannot certify other queue routes, the whole F12–F14 matrix, the L2 migration, the rendered interface or model behavior.
