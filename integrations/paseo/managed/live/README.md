# Caller-scoped schedule delegation

The [job](../../../../.github/workflows/paseo-managed.yml) uses the original
[Paseo daemon](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c)
and the verified AgentKernel G1R package. It runs with loopback networking
only. The temporary upstream copy records entry to ScheduleService.pause.
The [judge](judge.mjs) checks deliberate failures before the host run.

## HP13 and HP14

The operator issues a fresh directory with [prepare.mjs](prepare.mjs) for
each installation. It copies the [server contribution](../plugin/index.server.ts)
and creates its installation ID. Install the verified kernel tarball in that
directory. Keep the same directory on reload and restart. Preparing a new
directory creates a new generation even when the plugin ID is reused.
Paseo retains the previous SQLite file. Reusing an old directory also reuses
its generation, so do not restore it as an independent installation.

The owner enables the plugin and invites an operator with workspace read
and automation management permissions. The operator authenticates with a
device key and creates two schedules with the same future cadence. One
receives a native pause and resume. The other receives a delegated pause
and a native resume. Both use the same operator and the native schedule
service. The plugin delegates an application command to that service.
It never takes over the host scheduler or starts a provider.

The server contribution accepts only a live non-service caller. It checks
both permissions and uses the call's own Paseo API to read the schedule
and issue the pause. A handle belongs to the host, plugin installation,
account and business key. The kernel persists the input, claim, stop
and result in the plugin's own directory. It stores no credentials.
The plugin checks the claim before touching the schedule. A failed reply
leaves an unresolved operation for reconciliation.

The [controller](control.mjs) checks the handle after reconnect, plugin
reload and daemon restart. It revokes the operator's automation permission,
checks that the subscription closes, and verifies rejection through both
native and plugin routes. It also tries another account, a disabled plugin
and a fresh installation. After shutdown the controller reads the schedule
files, pause-call log and plugin database independently.

A0 supports direct schedule control. The durable task and recovery contract
requires an expanded A1 comparison before any maintenance claim. This case
does not verify the old 0.22.4 storage bridge, model sessions, production
tool attribution, shared-turn delivery, successful provider work or L2.
No record from a different operation substitutes for those checks.
