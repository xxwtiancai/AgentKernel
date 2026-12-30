# Paseo workspace creation recovery

P.X01 verifies native creation claims and receipt recovery for a managed
directory. [Paseo 45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c)
owns admission, the receipt, the workspace directory, and the registry.
[The adapter](workspace.mjs) derives one stable request key from an
authorized scope, source, account, and operation. The host must supply
that identity independently of the requested workspace. The adapter
requires native creation receipts and checks their identity. It does
not start a second retry loop or write to the host database.

The [isolated job](../../../../.github/workflows/paseo-creation.yml)
uses the locked daemon and the existing Codex 0.180.0 client baseline.
It installs the G1R archive in a separate consumer. Each side starts
with its own empty home and a loopback-only network. No credentials,
initial prompt or model turn are supplied.

## Cases

1. The original daemon creates a directory. A new daemon reopens its
   home and serves the same receipt. A changed title with the same key
   must conflict. A different operation cannot claim the same directory.
2. A temporary [instrumented host](instrument.mjs) pauses after actual
   provisioning and before saving the workspace descriptor. The parent
   kills this worker and opens a new one. The pending claim must become
   an unknown outcome. Two replays must preserve one directory.
3. The daemon reports the workspace ready, then opens an actual Codex
   app-server session. The intervention point is after the native
   `createSession` promise resolves and before local agent registration.
   The parent requires both the workspace progress event and the
   provider marker before killing the worker. Failed provider startup
   cannot satisfy this case. The client receives no task or prompt.
   This tests session creation only and provides no E4 evidence.

Each case runs three independent pairs, each with a new home per side.
A direct native key runs first, then the scoped adapter key. A0 meets
the per-key native contract if the native pass
succeeds. The scoped mapping is additional integration cost. The
[controller](control.mjs) checks receipt phase, resource claims, registry,
creation time, directory ID, device and inode before and after restarting.
The [judge](judge.mjs) first rejects deliberate corruptions. The traces
omit paths, account values, session IDs and message bodies. Timing includes
startup, restart and shutdown, and peak RSS in JSON covers the controller.
The job cannot establish a performance or migration benefit.

The fixture uses trusted caller metadata in isolated homes. Authorization
on the actual plugin channel, restricted accounts and cross-account
revocation require the HP13 and HP14 paths. If the Codex executable is
unavailable the provider case remains open. Earlier cases retain their
own evidence.
