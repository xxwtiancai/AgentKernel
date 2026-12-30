# Supervise a local Node service

Use `agentkernel-scheduler/services` in the trusted Node host. Each
supervisor owns its child handles. Give it a unique task attempt ID as
the owner and a stable key for each request. Authenticate owners and
approve modules, recipients and local endpoints in the host. A service
reference identifies a process. It does not authorize a caller.

## Start a preview

Create one supervisor for the lifetime of the host's work. Register the
service after the scheduler has reserved its process capacity. Keep its
cleanup report separate from the task result.

```js
import { createServices } from "agentkernel-scheduler/services";
import { fileURLToPath } from "node:url";

const services = createServices();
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
| `closeOwner(owner)` | Close the attempt to new work and release its remaining references. A retry observes the same operation. |

The default readiness timeout is 10 seconds per observation. The default
shutdown grace period is 2 seconds per step. Set `timeoutMs` and
`graceMs` in `createServices` to change them. The supervisor requests
graceful shutdown, then escalates through the original child handle
with SIGTERM and SIGKILL if needed. It never signals a numeric PID
supplied by a caller.

A `released` report requires an instance-bound stop receipt, a successful
child exit and a refused connection on the old port. A port now owned
by someone else stays untouched. A borrowed reference reports
`preserved`. For `unknown`, check `risk` and the separate `exit` record.
Keep the reservation until the host accounts for any residual writes.

## Scope of the evidence

The driver observes the direct child and the declared endpoint. The
shutdown callback must await any subordinate work and reject if it
cannot confirm cleanup. A detached writer on a different port needs
its own registration or a host process-tree observer. The child also
runs its callback when the parent disconnects. The in-memory supervisor
cannot recover a dead parent's handle or attest to that cleanup after
a restart. Preserve the original instance and outstanding obligations
in the host store. Never reconstruct control from a PID or a port.
