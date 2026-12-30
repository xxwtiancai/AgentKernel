# Select an environment and reconcile remote work

Use `selectEnvironment`, `trackRemote`, and `reconcileRemote` from
`agentkernel-scheduler/v2`. These pure decisions can run against a host
snapshot. The host authenticates each report, persists the decision, and
owns execution and its write permission.

## Select a paired target

A placement scope names the domain, caller, project, and provider. The
host supplies the permitted environment keys for that exact scope. Each
key identifies a machine installation and pairing generation.

```js
import { selectEnvironment } from "agentkernel-scheduler/v2";

const scope = { scope: "team", principal: "editor", project: "site", provider: "build" };
const target = { environmentId: "linux", instance: "linux-7", pairGeneration: 2 };
const facts = {
  ...scope, revision: 21, complete: true, nowMs: 1000, permitted: [target],
  candidates: [{
    ...target, connected: true, heartbeatUntilMs: 3000,
    tags: ["linux"], capabilities: ["git"], weight: 1, receivedAt: 900,
    resources: {
      cpuCount: 4, cpuUtilization: 0.25, sampledAt: 880,
      availableMemoryBytes: 8192, totalMemoryBytes: 16384,
    },
  }],
};
const choice = selectEnvironment({ ...scope, capabilities: ["git"] }, facts);
```

Automatic placement needs a complete snapshot of eligible environments.
A supported provider and project must be part of the host's permission
check. Required tags and capabilities must all be present. A disconnected
host or expired heartbeat excludes that candidate.

A named request must include `target`. Set `facts.explicit` independently
from the authenticated user action. Both keys must match the permitted
installation. A named target that goes offline waits. Revocation or a
different installation denies placement. Never substitute another host.

The default `always-on` policy ranks stable machines first. An omitted
`alwaysOn` counts as stable. The `capacity` policy compares all eligible
machines together. Both policies score each machine by multiplying
weight, CPU count, idle CPU fraction, and free memory fraction. A tie
preserves input order. A score must be finite and positive.

Use receiver timestamps. Set `comparableClocks` only when the host can
compare the remote sample time to its own clock. The selector accepts
samples up to 15 seconds old and up to five seconds ahead. CPU use must
remain below 95%. Free memory must exceed 5%. A missing sample excludes
the machine. A recommendation carries the observed revision. Check the
current revision, grant, pairing, capabilities, and capacity again before
dispatch.

## Recover an uncertain launch

1. Call `trackRemote` with the chosen target, scope, session, task, attempt,
   operation ID in `requestId`, and a lowercase SHA-256 `inputDigest`.
   Persist the returned intent before the first send. Keep the original
   bytes in host storage.
2. On a transport failure, query the same key and target. Bind the
   authenticated report to the original key, installation, and current
   connection generation. Use a positive per-operation sequence that
   increases across reconnects.
3. Call `reconcileRemote(state, observation, authority)`. Derive
   `authority.operation` from the current trusted assignment. Never take
   it from remote input. Persist `next` with a conditional write on the
   previous state and the single-writer generation. Include any action
   in the same outbox transaction. On conflict, reload and decide again.
4. A `reattach` decision identifies the existing remote task. Reuse it
   without starting another task. Repeated observations of that task
   cannot issue another attachment in the same connection generation.

A missing record or incomplete observation leaves the outcome unknown.
A different remote task is a conflict. A late result leaves the current
decision intact. Preserve the late evidence in the host's history.
A `complete` observation records technical completion. Only separate exit
evidence can release physical resources.

A retry needs a complete failed or abandoned predecessor, an independent
writer fence, and fresh retry approval. A local abandonment uses
`taskSettledHere: 2`. A success conflicting with abandonment remains
unknown. A circuit break blocks retries. The retry decision does not
issue a permit. Run the ordinary admission checks for the next attempt.
Keep writes frozen if both sides cannot agree on an authority.

## Sources and limits

The selector adapts T3's [pinned load calculation](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/packages/client-runtime/src/load-balancing.ts#L4-L46).
It adds pairing, telemetry validation, and explicit target checks. The
retry prerequisite adapts [Orca's remote record](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/remote-owned/remote-dispatch-records.ts#L40-L65).
The package carries both MIT notices. The reference cases use the
[original T3 inputs](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/packages/client-runtime/src/state/projectGrouping.test.ts#L25-L73)
and the same Orca predicate as the G4 comparison.

The loopback test uses two local Node processes and a dropped HTTP
response. It covers process and transport behavior on one machine.
It does not establish remote enrollment, cross-machine fencing, transfer
of a live session, or SSH and container isolation.
