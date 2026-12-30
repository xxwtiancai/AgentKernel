# Route a follow-up to a worker

`planFollowUp(snapshot, request, authority)` from
`agentkernel-scheduler/v2` selects a dispatch for one message. The
function reads a complete snapshot and returns a decision without
writing to a mailbox or starting a worker.

```js
import { planFollowUp } from "agentkernel-scheduler/v2";

const version = { scope: "export", revision: 5, epoch: 1 };
const snapshot = {
  ...version, complete: true,
  dispatches: [
    { id: "A", previous: null, status: "completed", worker: true, federated: false },
    { id: "B", previous: "A", status: "pending", worker: true, federated: false },
  ],
  resources: [],
};
const authority = { ...version, allowedDispatches: ["A", "B"] };
const result = planFollowUp(snapshot, { dispatch: "A", type: "question" }, authority);
// { kind: "steer", dispatch: "B" }
```

## Inputs

Read the dispatches and resource assignments from one authorized host
snapshot. Use a scope that includes the host and run. Advance the revision
on changes to dispatches or resources, and the epoch on handoff. A partial
page cannot establish that a chain ends. Set `complete` to false until the
host has read the entire chain.

Each dispatch names its immediate predecessor in `previous`. Use `null`
for a root. `worker` records whether this dispatch represents a worker.
`federated` identifies a remote dispatch. Valid statuses are `pending`,
`dispatched`, `completed`, `failed`, and `circuit_broken`.

Each resource has an ID, the original dispatch in `origin`, its current
`owner`, and a list of previous dispatches in `former`. Supply only the
latest former assignment per dispatch. Current ownership takes priority.
Every origin must reach its owner through explicit successors, recorded
transfers, or both. Naming an unrelated worker as the origin cannot
authorize its resource. Conflicting ownership records invalidate the
snapshot.

An explicit follow-up takes priority over a transfer. If that follow-up
failed without a worker or a resource, the transfer still applies. For
example, A transferred a terminal to C and B followed A. If B failed
before it acquired a worker, both A and B resolve to C. If B completed
on a separate branch, the host must reconcile the conflict first.

The host supplies `authority` separately from the message. Bind
`allowedDispatches` to the authenticated sender, message purpose, current
revision, and handoff epoch. Authorization must cover the original and
selected dispatches. To nominate a resource for reuse, it must also cover
its origin and owner. Never copy these grants from the message body.

## Decisions

| Kind | Meaning |
| --- | --- |
| `mailbox` | Keep the message at its original dispatch. |
| `steer` | Route to the successor's mailbox. Check the endpoint's actual delivery capabilities before choosing how to send. |
| `start` | Consider a follow-up for the named dispatch. If present, `resource` identifies the existing resource for the admission check. |
| `unknown` | No destination. The reason is `stale`, `incomplete`, `invalid`, `missing`, or `denied`. |

Only `status`, `dispatch`, and `handoff` can nominate a new local worker
turn. An active successor receives the message directly. A failed
follow-up without a resource can inherit the nearest predecessor's
resource. A missing dispatch, fork, broken reference, or cycle never
creates a new worker. Malformed fields throw a `TypeError`.

Before delivery or admission, recheck authorization and compare the
snapshot version with current host state. Commit the original operation
key and successor claim together. If another caller created a successor,
read the new facts and plan again. The result conveys no execution grant.

## Source

The decision rules adapt Orca's
[worker-follow-up-plan.ts](https://github.com/stablyai/orca/blob/8a238481be32889e88b0c8c1abe4bb4049069fea/src/main/runtime/orchestration/db/dispatch-context/worker-follow-up-plan.ts#L15-L93)
under the [MIT license](../../licenses/orca-MIT.txt). AgentKernel builds
the four lookup maps per snapshot, validates the entire graph, and
checks authorization. The maps never survive a call.
