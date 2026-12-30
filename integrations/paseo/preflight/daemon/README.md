# Paseo daemon schedule control

G6a adds a live, no-model [PA09](../../../../docs/architecture/coordination/coverage/paseo.md#replacement)
path to the [queue-store experiment](../README.md). The [Actions job](../../../../.github/workflows/paseo-preflight.yml)
uses the fixed [Paseo source](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c)
and the same G1 archive as the three-host preflight. Upstream [licensing](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/LICENSE)
stays with that checkout. No host code ships in the SDK.

The host uses its npm lock, server dependency build and source worker
entry. The controller follows the [worker heartbeat and graceful shutdown protocol](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/daemon-e2e/daemon-shutdown.e2e.test.ts#L9-L72).
The original DaemonClient sends schedule RPCs through a real WebSocket.
The disposable local session exercises the host's `automation.manage`
path. Each trial uses a fresh network namespace with only loopback.
The system creates that namespace, drops privileges and launches the
controller as the runner user. Failure to isolate the trial fails the job.

The seed worker creates and pauses one schedule with a future UTC
occurrence and no initial run. It exits before the job copies its home.
A0 reopens one copy, inspects the schedule, resumes it, then pauses it
twice. The stock host meets this narrow requirement, so A1 equals A0.
The observer trial repeats those operations on the second copy and gives
the package only the ID and status returned by each original response.
A ready result means the administrative hold is clear. It conveys no due
time, dispatch permission, or execution claim.

The judge first checks positive and deliberately corrupted records. A
successful pair requires matching request IDs on every response, the same
persisted schedule after excluding the two mutation timestamps, no scheduled
run, and no stored agent, queued message or queue allocation. File and
SQLite checks run after shutdown. Artifacts contain no home directories,
passwords, client credentials, raw schedule text or daemon logs.
Timing covers worker startup through shutdown. The JSON peak RSS describes
the controller, and the time files record the OS command measurements.
These single trials cannot support a speedup claim.

The experiment leaves provider dispatch, account restrictions, live
subscription delivery, actual tick contention, full G6a, U01 and L2 open.
The native worker still owns every scheduling decision. The original
comparison continues to work with the observer removed.

## Observed result

[Run 52793485151](https://github.com/xxwtiancai/AgentKernel/actions/runs/52793485151)
at fe85c95 passed the control path on Node 24.16.0 and SQLite 3.53.0.
Both trials returned paused, active, paused and paused. Both left one
paused schedule with zero runs. The observer returned wait, ready, wait
and wait. Neither database contained any agent, queued message or queue
recipient row. The judge rejected all ten deliberate corruptions.
The downloaded [evidence archive](https://github.com/xxwtiancai/AgentKernel/actions/runs/52793485151/artifacts/18258138083)
matched SHA-256 `83b4637abc0d57e026a55f198946c1eb9bd623b1f155ce10f7fb8f926bfa8240`.

## Transient effects in the PA09 control path

The original result above counts stored rows after shutdown. It cannot
detect a transient allocation or a call that failed before a row appeared.
The extended job first repeats the unmodified operation on the stock host.
It then applies [instrumentation](instrument.mjs) to the disposable runner
checkout, after checking the pinned hashes. Both measured runs use the
same instrumentation. They read identical copies of the seed.

A separate positive control uses another copy. A real queue insertion
and withdrawal exercise the recipient allocator and both writes. A
`scheduleRunOnce` RPC on the paused schedule exercises manual run ID
allocation, persistence, and the real runner. Before opening a workspace,
the control invokes the creation and execution methods separately. Each
fails deliberately on entry, before credentials, clients, or models can
be used. The execution probe receives the run ID as a sentinel. The
controller checks that the same schedule and run ID appear throughout
and that the daemon persisted the expected failure. This tests probe
sensitivity only. It produces no agent or model result.

[The judge](check.mjs) requires the two measured passes to record only
the active and paused file writes in that order. It rejects lost probes,
extra allocations, queue changes, provider calls, or a second pause
write. It also compares the schedule digest and final database counts
against the unmodified host. Raw probe files stay in disposable homes.
The public results contain event names and counts. The positive control
exercises the manual allocator. Both allocator sites are observed, but
timer contention and successful provider execution need separate tests.
