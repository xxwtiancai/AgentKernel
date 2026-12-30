# Paseo 0.22.4 owner compatibility

The [pinned daemon](https://github.com/getpaseo/paseo/tree/c0accf5796c054f3c5a7efb20db2e85ea9af049e)
gives an RPC handler a [plugin service client](https://github.com/getpaseo/paseo/blob/c0accf5796c054f3c5a7efb20db2e85ea9af049e/packages/server/src/server/plugins/plugin-process.ts#L979-L994).
The [service session](https://github.com/getpaseo/paseo/blob/c0accf5796c054f3c5a7efb20db2e85ea9af049e/packages/server/src/server/websocket-server.ts#L1490-L1497)
has owner permissions. The old [handler contract](https://github.com/getpaseo/paseo/blob/c0accf5796c054f3c5a7efb20db2e85ea9af049e/packages/plugin/src/server/contracts.ts#L12-L82)
omits the end user's account and origin. It also lacks the new host and private data directory.
The [legacy plugin](plugin/index.server.ts) exposes the available fields and refuses pause requests.
An account in the payload cannot supply the missing authority.

The [owner bridge](owner.mjs) runs in the embedding application. The application
supplies its own trusted DaemonClient, expected server ID, installation
generation and private SQLite path. Use a connection to the daemon's
[private Unix listener](https://github.com/getpaseo/paseo/blob/c0accf5796c054f3c5a7efb20db2e85ea9af049e/packages/server/src/server/owner-ipc.ts#L120-L190).
Keep these values outside plugin inputs. Rotate the installation generation
on replacement. Never attach a current account database to this daemon.

The bridge checks the server's current session record before opening the
store, returning a previous result or issuing a pause. It requires the local
owner credential, direct IPC, one live socket and automation permission.
The daemon also enforces its own session permission ceiling. The bridge
calls the original client's schedule API. Only the application opens the
kernel database. No daemon password or account mapping is transferred.

The [isolated job](../../../../.github/workflows/paseo-legacy.yml) creates two
future schedules under one owner. A0 pauses one directly. The bridge pauses
the other and reopens the same key after restarting the daemon. An
independent pause-call log, schedule files and SQLite reader must show
one effect per schedule, no scheduled runs and one completed task.
An untrusted loopback client reuses the owner client ID. A separate
IPC client has a reduced permission ceiling. Neither may use the bridge.

This checks HP13 for the original 0.22.4 build alone. It cannot prove
per-user authorization, provider execution, a full cross-version migration
or an L2 takeover. Legacy hosts without the authenticated owner socket
must leave managed writes disabled. Compare the [main version](../live/README.md)
separately. The [upstream license](https://github.com/getpaseo/paseo/blob/c0accf5796c054f3c5a7efb20db2e85ea9af049e/LICENSE)
remains with the original checkout.

[Run 52804291467](https://github.com/xxwtiancai/AgentKernel/actions/runs/52804291467)
at `1d1e7ae` recorded two pause calls across both schedules, zero runs
and one completed kernel task. Restart preserved the original task handle.
All seven refusal checks passed. The judge rejected 18 altered observations.
