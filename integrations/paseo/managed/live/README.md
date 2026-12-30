# Caller-scoped schedule delegation

The [job](../../../../.github/workflows/paseo-managed.yml) uses the original
[Paseo daemon](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c)
and the verified AgentKernel G1R package. It runs with loopback networking
only. The temporary upstream copy records entry to ScheduleService.pause.
The [judge](judge.mjs) checks deliberate failures before the host run.

## HP13 and HP14

Install the verified kernel tarball beside the [server contribution](../plugin/index.server.ts).
After installing the plugin, the administrator calls
[`activate(admin, pluginId)`](prepare.mjs) once. This uses Paseo's
host settings reset RPC, which requires `daemon.manage`. The plugin
rejects commands until the administrator saves the new installation ID.
The schedule operator does not receive administrative permissions.

Paseo [retains host settings across reload and disable](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/plugins/settings.e2e.test.ts#L170-L183).
On removal, [the host deletes the settings](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/plugins/index.ts#L877-L901)
and keeps the plugin data directory. When settings are missing, the
plugin generates a fresh ID before it serves requests. It rejects an
attempt to write a previous ID through the settings API. Copying the old
SQLite file or reinstalling the same code cannot reactivate a previous
handle. Administrators must not restore an old settings file from backup.
This test covers completed removal through the host API. It does not
establish recovery after the host fails partway through removal.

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
native and plugin routes. It also tries another account and a disabled
plugin. It removes and reinstalls the original directory, then repeats
the installation from a different directory. A new submission with the
same business key gets a distinct handle. After shutdown the controller
checks the schedule files and pause-call log. It reads both retained
pending records from SQLite and confirms neither received an attempt.

A0 supports direct schedule control. The durable task and recovery contract
requires an expanded A1 comparison before any maintenance claim. This case
does not verify the old 0.22.4 storage bridge, model sessions, production
tool attribution, shared-turn delivery, successful provider work or L2.
No record from a different operation substitutes for those checks.
