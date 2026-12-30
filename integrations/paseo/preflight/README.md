# Paseo G6a queue preflight

This check covers one native storage operation in [PA03](../../../docs/architecture/coordination/coverage/paseo.md#replacement).
It runs the production SQLite queue that Paseo wires into its
[daemon](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/bootstrap.ts#L640-L653).
It leaves G6a open. It cannot establish that an installed plugin, daemon,
remote peer or real provider preserved the same side effects.

## Frozen input and observation

On an isolated Ubuntu Actions runner with Node 24.14.0, set absolute paths
for `HOST_SRC` to the clean upstream checkout at
`45e16b0b7e6ab5f51d3eb2784b25d0cab395990c`, `OUT` to a fresh evidence
directory and `KERNEL_TGZ` to the pinned package. Invoke
`bash integrations/paseo/preflight/run.sh`. The runner transforms the seven
complete TypeScript modules with Node's built-in compiler and preserves
their relative imports. The runtime graph contains only Node built-ins.
It records the upstream lock digest and emitted files. No dependency
installation in the upstream checkout or edits to the checkout are needed.

The baseline is A0. A1 adds zero lines for this slice because the native
store already supports the entire scenario. The original process runs
before the SDK install. F18 runs before either process. The second process
adds a passive SDK selector to the same enqueue, hold, promote, claim,
duplicate claim and withdrawal sequence. Each process starts with an empty
Paseo SQLite database in memory. This avoids file-backed WAL and does not
establish persistence across restarts. Both sides read all queue rows,
the next sequence and SQLite's change count in one final transaction.

The observer receives only the hold and promotion return values. A single
idle **queue** slot is the declared comparison input. It is not evidence of
provider capacity. The observer never calls a store method, allocates a
host ID, reads credentials, sends a prompt or controls a claim. The original
promoted prefix supplies the claim ID. The score requires a held queue to
yield no choice, the released prefix to yield M1, one successful claim,
no second claim, the expected persisted rows, and identical row digests
and write counts. The queue has no outbound provider connection. External
send counts, business-state changes outside this store and actual account
visibility remain unmeasured.

Each record includes elapsed nanoseconds from the first enqueue through
the withdrawal response and the process high-water RSS in KiB. A single
trace in each process is a diagnostic. It cannot support a performance claim.

## Remaining host obligations

| Responsibility | Native input and remaining observation |
| --- | --- |
| K01 | PA01, PA02, PA05, PA09, PA10. Verify actual authorization and session identity before admission. |
| K02 | PA01, PA06, PA07, PA11, PA12, PA14. Verify dependency, permission and workflow decisions. |
| K03 | PA03, PA08, PA09, PA11, PA12. This trace covers queue prefix order only. |
| K04 | PA01, PA05, PA08 to PA10, PA12, PA13. Verify actual execution capacity and release. |
| K05 | PA02 to PA04, PA06 to PA08, PA14. This trace covers only the queue store's held state and claim. |
| K06 | PA04, PA07, PA13. Verify one trusted binding per message and artifact. |
| K07 | PA08 to PA10, PA13. Verify restart, retry and scheduling through the installed daemon. |
| K08 | PA05, PA08, PA10, PA13, PA14. Verify stop, handover and rejection of old writers. |

U01 still needs the effective catalogs for real roles, service identities,
devices and plugin generations. Use existing authorized evidence. A second
discovery request could refresh credentials or alter a session.
[Full B2](../../../docs/architecture/coordination/evidence/comparisons.md)
requires independent A0 and A1 host builds, the complete L2 patch, support
for native return, and an upgrade and rollback drill. Retain the original
source, lock, executable and state format at handover. This preflight has
no takeover to roll back. Removing the observer restores the exact A0 path.
