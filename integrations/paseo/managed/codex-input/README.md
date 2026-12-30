# One queued input at the Codex process boundary

The [HP15 workflow](../../../../.github/workflows/paseo-input.yml) compares
[Paseo 45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c)
with a [one-line host patch](forward.patch). Each trial uses a fresh home,
a real daemon, a managed workspace, one Codex 0.180.0 session and one queued
message. The network namespace has only loopback. The client has no model
credentials or remote endpoint access. The loopback listener counts the
request and refuses it with HTTP 403. It never forwards the request or
returns any inference content. An offline provider failure is
required. The test never records a model result.

The host normally forwards the first message ID in a dispatch batch to
the provider adapter. The patch carries that ID through
[turn/start](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/app-server-protocol/src/protocol/v2/turn.rs#L187-L198)
when the adapter receives a client message ID. The parameter remains absent
for calls without one. This probe requires a single-item batch. It rejects
mixed inputs rather than assigning the entire batch to the first sender.

Both trials use the [same observations](instrument.mjs). The controller
compares the client receipt and actual queue dispatch with the transmitted
request, native response and raw
[item/started](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L1456-L1463)
notification before Paseo can assign an ID by matching text. The
[judge](judge.mjs) checks the request number, process, thread, turn, item
and [user-message client ID](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L328-L333).
Missing or ambiguous evidence fails the check. The archive contains
synthetic identifiers and timings. It excludes prompts and raw logs.

This test cannot attribute a tool invocation to an input. In particular,
the [dynamic tool request](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L1830-L1841)
identifies a thread, turn and call. A batch or later steer can leave more
than one candidate input in that turn. Keep the outcome unconfirmed in
that case. HP15 still requires independent per-call and artifact evidence.
