# Authorize one tool invocation

Use an `approval` event in a managed v2 domain for a tool invocation
on a running worker. The domain records the request, decision, effective
scope and first consumption. This path does not start a worker, dispatch
a tool, answer a question or release its grant.

## Bind the request

The host verifies the worker's identity and reads the current task,
attempt, grant and plan version. Use a stable invocation ID for the
business operation. Identify the target instance, resource and action
as the executor sees them. Digest the exact authorized parameters before
disclosure. Keep credentials and raw arguments outside the event.

```ts
import type { ApprovalRequest } from "agentkernel-scheduler/v2";

const request: ApprovalRequest = {
  kind: "request",
  id: "publish-check",
  call: {
    task: "build",
    attempt: activeAttempt,
    grant: activeGrant,
    version: "v4",
    invocation: "publish-23",
    target: "repository-1",
    resource: "artifact-23",
    action: "publish",
    paramsDigest: verifiedDigest,
  },
  requested: "permanent",
  to: "reviewer",
  untilMs: deadline,
};
```

The worker needs the roster's `report` permission for itself. The
named reviewer must be an active `user` with `answer` permission for
that worker. A change of task owner does not change the reviewer.

## Authenticate each command

Send `{ kind: "approval", command }` as the event fact. Assign a distinct
event ID to each operation and reuse that ID only for its exact replay.
The request ID stays constant.

Supply a fresh `ApprovalEvidence` object in `facts.approval` at every
entry point. The host must obtain the current caller, authority,
decision and original request independently of untrusted tool input.
Evidence includes the host scope, policy, namespace, domain generation,
principal, member generation, instance, authenticated source, allowed
flag, original request, exact command, evidence expiry and an opaque
audit reference in `basis`. The host checks the actual effective grant
before recording an allow. Never derive `source: "human"` from a chat
message, model reply, automatic grant, service account or agent acting
on a person's behalf.

| Command | Verified caller | Result of a fresh commit |
| --- | --- | --- |
| `request` | Executing worker | Records pending authorization and both identities |
| `allow` with `untilMs` | Named human reviewer | Records one effective use with the earliest deadline |
| `deny` | Named human reviewer | Closes a pending request without a grant |
| `withdraw` | Requester, assigned human or host | Revokes a pending or unused approval |
| `expire` | Host | Closes a pending or unused approval at or after its deadline |
| `consume` with `call` | Executing worker at the tool boundary | Records the single authorized attempt |

A request may ask for a session or permanent grant. This API supports
only a single effective use. Its deadline is the earliest of the
request deadline, the human's decision deadline and the allow evidence
expiry. Consumption also requires current host authorization. Deadlines
use the host clock in milliseconds and exclude the upper bound. An
expired grant cannot be consumed even before the host records its
`expire` command.

## Execute at the boundary

Check the current policy, live identities and exact invocation at the
executor. Use the application's authoritative transaction to commit
`consume`. Only a newly committed `applied` outcome permits an attempt.
A proposed `decide` result, a nested write before the outer commit or a
replayed receipt cannot authorize execution. Do not expose the domain's
full state to untrusted callers.

After a crash between consumption and an execution receipt, reconcile
the original invocation ID at the destination. A consumed record alone
does not prove that an external effect occurred. Fence stale senders and
recheck any required destination policy before writing. A host that
cannot enforce those checks must keep the operation unavailable.
