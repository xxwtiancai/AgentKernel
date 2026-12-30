# Paseo local notification selection

This L1 patch replaces the choice of a device that raises a plugin alert for one account. It targets [Paseo 0.23.1 at 45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c) and the installed `agentkernel-scheduler/v2` entry. The host license and the modified source are pinned in [run.sh](run.sh). The original daemon and its Apache-2.0 license stay in the runner's isolated checkout. The patch changes [the notification plan call](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/notifications/index.ts#L104-L115). The registered test plugin and heartbeat inputs follow [the upstream notification test](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/plugins/plugin-notifications.e2e.test.ts#L60-L190).

## Apply and revert

In the matching host worktree apply [notify.patch](notify.patch) and copy [recipient.ts](recipient.ts) to `packages/server/src/server/ak-notifications.ts`. Make the same installed SDK available to `packages/server`. Preserve the original lockfile, authorship and distribution terms. The host owns activation. No client or plugin request changes the policy.

- Set `AGENTKERNEL_PASEO_NOTIFY_PLUGIN` to one installed plugin ID. `AGENTKERNEL_PASEO_NOTIFY_MODE` defaults to `native`.
- `shadow` returns the native result. It computes the projection from the already authorized states, without touching the queue, allocating a host ID, querying an account, updating an unread marker or sending anything.
- `managed` calls the installed package once for each account. The priority selector ranks the eligible devices by recent activity. A present device focused on the target suppresses the alert for its account. Each event has one possible in-app recipient per account. This comparison uses one transient choice and reserves no compute resources.
- Host code can call `localNotifications.switchMode(expectedGeneration, next)` to change the selected branch in place. The first generation is zero. The call returns the new generation. A stale generation fails. There is no asynchronous gap between choosing the recipient and the host's client delivery loop. The event that was already sent retains its native key and pending receipt. Revert to `native`, drain receipts, then remove the patch and SDK together when stopping that daemon.

Paseo keeps access checks, device presence, grouping by account, rates, deduplication, notifications to other plugins, actual WebSocket delivery and phone authorization. Neither branch owns the agent task queue. The package receives no account credentials or notification body.

## Isolated acceptance

[The Actions job](../../../.github/workflows/paseo-local.yml) runs the unchanged daemon before applying the patch. It checks the judge against corrupt observations, compares the selector to the pinned original, and exercises disabled, shadow and active modes in separate homes. A final instrumented run switches modes with a receipt in flight. Its IPC controls and pause point are test-only. The fixture uses real client subscriptions with two devices on the same account and a separate read-only observer. It records incoming events in separate files before comparing them with RPC receipts.

The original handles this workload already. Use absolute patch costs. No migration savings or 25% claim follows. This covers PA07 and HP12's in-app path and a subset of F12–F14. It does not establish delivery to a phone, whole-host report recovery, a persistent generation fence across multiple daemons, a simultaneous question and task dispatch, or L2 takeover. The schedule witness exercises an independent native operation and does not start a provider. The CI network namespace has only loopback.
