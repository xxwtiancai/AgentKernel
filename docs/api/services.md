# Supervise a local Node service

Use `agentkernel-scheduler/services` in the trusted Node host. Each
supervisor owns its child handles. Give it a unique task attempt ID as
the owner and a stable key for each request. Authenticate owners and
approve modules, recipients and local endpoints in the host. A service
reference identifies a process. It does not authorize a caller.

## Start a preview

This example runs a read-only preview on Node 24. Create one supervisor
for the lifetime of the host's work. Register the
service after the scheduler has reserved its process capacity. Keep its
cleanup report separate from the task result.

```js
import { createServices } from "agentkernel-scheduler/services";
import { fileURLToPath } from "node:url";

const services = createServices({ restrictChildren: true });
const preview = await services.start("build:1", {
  key: "preview:1",
  module: fileURLToPath(new URL("./preview.mjs", import.meta.url)),
});
if (preview.phase === "ready") {
  services.share("build:1", preview, "review:1");
}
const reports = await services.closeOwner("build:1");
const last = await services.closeOwner("review:1");
```

The child runs the specified absolute module with the supplied `args`.
It receives a fresh instance ID and the Node IPC channel. It does not
inherit the host's environment variables or Node launch flags. Supply
only trusted code. This driver provides no sandbox.

In `preview.mjs`, listen on the IPv4 loopback address. Return the
instance ID as a header on the readiness path. Call `serviceReady` once
the listener is bound.

```js
import { createServer } from "node:http";
import { serviceReady } from "agentkernel-scheduler/services";

const preview = createServer((request, response) => {
  if (request.url === "/.well-known/agentkernel") {
    response.setHeader("x-agentkernel-instance", process.env.AGENTKERNEL_SERVICE_INSTANCE);
    response.end();
    return;
  }
  response.end("Preview");
});
preview.listen(0, "127.0.0.1", () => {
  serviceReady(preview.address().port, () => new Promise((resolve, reject) => {
    preview.close(error => error ? reject(error) : resolve());
  }));
});
```

The parent compares the IPC announcement with a fresh HTTP response.
The probe sends no expected instance ID. `services.probe(owner, ref)`
rechecks reachability. `services.inspect(key)` reads the latest local
observation. A disconnected child can still hold resources.

## Release only what this attempt controls

| Operation | Effect |
| --- | --- |
| `start(owner, spec)` | Concurrent retries of an identical request share one launch. A conflicting request or reuse after release fails. |
| `borrow(owner, { key, instance, port })` | Probe an existing endpoint. Releasing it drops the reference and leaves the service running. |
| `share(owner, ref, recipient)` | Add a named owner. Only the last release requests shutdown. |
| `retain(owner, ref, recipient)` | Transfer sole ownership. The original owner loses the right to stop or reacquire that instance. |
| `release(owner, ref)` | Check the owner, key and instance. A repeated release sends no further stop. |
| `closeOwner(owner)` | Close the attempt to new work and release its remaining references. A retry receives a fresh copy of the same reports. |

The default readiness timeout is 10 seconds per observation. The default
shutdown grace period is 2 seconds per step. Set `timeoutMs` and
`graceMs` in `createServices` to change them. The supervisor requests
graceful shutdown, then escalates through the original child handle
with SIGTERM and SIGKILL if needed. It never signals a numeric PID
supplied by a caller.

The direct process reaches `phase: "stopped"` after an instance-bound
stop receipt, a successful child exit and a refused connection on the
old port. A port now owned by someone else stays untouched. A borrowed
reference reports `preserved`. Only `cleanup: "released"` permits the
host to drop the whole reservation. For `unknown`, check `risk` and the
separate `exit` record.

## Scope of the evidence

With `restrictChildren: true` the supervisor starts the trusted module
under the [Node permission model](https://nodejs.org/download/release/v24.14.0/docs/api/permissions.html).
The module can read files accessible to the account and use the loopback
listener. The driver withholds permission to create child processes,
workers or native addons. This mode requires support for `--permission`
and rejects hosts already running under a permission policy. It fails
closed on Node 18. Its guarantee applies to trusted Node code only.

By default the supervisor observes the direct child and its declared
endpoint. Even a successful shutdown keeps `cleanup: "unknown"` and
`risk: "tree"` because a detached process may still be writing on a
different port. The host must account for descendants independently
before releasing the reservation. A shutdown callback must await
its own work and reject if it cannot confirm cleanup. The child also
runs its callback when the parent disconnects. The in-memory supervisor
cannot recover a dead parent's handle or attest to that cleanup after
a restart. Preserve the original instance and outstanding obligations
in the host store. Never reconstruct control from a PID or a port.
