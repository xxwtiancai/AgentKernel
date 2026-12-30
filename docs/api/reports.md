# Checking report ownership

Use `assessReport(report, authority)` from `agentkernel-scheduler/v2` in a host transaction. It returns a decision without allocating an ID, storing a result, acknowledging delivery or choosing a new task. The host reads its current binding, validates the caller and protects the final conditional write.

Each binding has a scope, an operation ID, an attempt, a grant, an execution instance, a generation and a version. Populate these from trusted native records. Keep opaque IDs intact. Use a canonical array for a compound identifier. Include the actual actor in the scope or operation where IDs are not unique across actors. A changed attempt or input version must change the binding.

| Host | Native operation to bind | Required evidence |
| --- | --- | --- |
| T3 Code | Parent delivery batch | Apply the complete pending event overlay before reading its current message and generation. |
| Orca | Worker Dispatch | Resolve the active task, consumer and execution owner in the claim transaction. |
| Paseo | Original queue message | Match the trusted sending identity, physical invocation, execution grant and artifact digest. |

An unauthorized request returns `denied`. Pass `current: null` when the host lacks authoritative evidence. That returns `unknown`. A mismatched binding gives `stale`, even when the payload matches. A new verified report yields `apply`. With a previously accepted report, an identical result yields `duplicate` and any changed JSON value yields `conflict`. Only `apply` may authorize a fresh write. Recheck the same authority before committing it.
