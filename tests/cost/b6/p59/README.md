# P59 file mailbox control

This is the independent A1 for the [B6 file case](../../../../docs/architecture/coordination/evidence/comparisons.md). The [project record](../../../../docs/roadmap/agentkernel-v2-projects.md#p59) and [public behavior boundary](../../../../docs/architecture/coordination/coverage/routes-public.md#p59--pi-messenger) define the scope. A0 is unavailable. No upstream package, source, or private file format is used. The wire formats below are local test conventions. This control covers parts of P59.C and P59.R. It does not establish compatibility with a particular installation.

## Frozen workload

The [hosted job](../../../../.github/workflows/p59-origin.yml) runs the observer controls first. Node 24.14.0 runs in a private Linux network namespace on a standard Ubuntu runner. Each trial starts with a new directory and two trusted local mail routes. One process scans each direction at a time. The host pre-creates the input and quarantine directories. Only the trusted host can bind the names of the sender and recipient. The receiver owns an immutable inbox on the same filesystem. It retains messages through the replay window.

1. Place the first five files in [workload.json](workload.json) on the billing to review route. With the recipient directory absent, scan once. Keep both valid files pending. Isolate the broken JSON, wrong sender and unsupported version without changing their bytes.
2. Create the recipient directory. Publish the legacy text note and version 1 request. Neither counts as read. In each interrupted trial, stop the scanner after the request appears in the inbox and before it removes the input. A new process rescans the original input.
3. Resubmit the original request with the same ID. Add the sixth file with that ID and a changed amount. The inbox keeps the original file and quarantines the conflict.
4. A separate process reads both records and computes the amount. Send its reply on the reverse route. A different process must read 875 cents with the reply bound to the original order.

The frozen sequence is normal, interrupted, normal, interrupted, normal, interrupted, normal, normal. One timeout, missing observation, changed accepted file, duplicate effect, wrong reply, or missed interruption fails the job. The host records distinct process IDs, termination signals, inbox contents, file identity, pending and isolated bytes, and separate append and read journals. No trial is dropped. This checks a committed append followed by process death. It does not cover power failure, competing writers, a receiver deleting mail during replay, or remote filesystems.

## Cost and receipt scope

`mailbox.mjs` contains the entire new delivery policy and file adapter. The job retains its source patch, SHA-256 and physical line count. Count nonblank lines except pure comments, including imports and braces. There is no formatter, manifest, installed dependency, or extra service. `dispatch.mjs` is the common invocation and fault recorder. `reader.mjs` is the independent business consumer. Both must remain identical across comparisons. The observer, documentation and workflow are separate in `cost.tsv`. Count every later implementation-specific adapter, configuration and compatibility change on its own side. A1 is a proposed control. No maintenance savings can be inferred from this run alone.

`observations.json` records raw per-process times including startup. The end-to-end interval starts after input creation and ends after the final read. It includes process starts, filesystem work, the injected failure and intermediate snapshots. `whole.time` reports resources for the whole observer run. These are diagnostic observations. A later paired comparison must keep the same permissions, receiver contract, ordering, trial count and workload, and alternate execution order on the same runner. No comparative latency claim follows from unpaired timing.
