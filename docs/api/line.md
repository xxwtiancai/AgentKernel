# Coordinate with the installed JSONL bridge

The [Go](../../bindings/go/coordination/main.go), [Rust](../../bindings/rust/coordination/main.rs), and [Swift](../../bindings/swift/coordination/main.swift) clients submit an order, ask for its unit price, and compute the total. They use the installed Node SDK as a child process. They start a new bridge for each command to exercise durable recovery.

## Requirements

Use Node 24 with the private `agentkernel-scheduler` archive installed in the consumer directory. The bridge uses Node's built-in SQLite driver. The Go sample uses the standard library. Swift uses Foundation. The Rust sample uses the standard library and a [JSON codec](../../bindings/rust/coordination/json.mjs) that calls Node's built-in JSON implementation. Keep that helper beside the Rust consumer in the current working directory. No additional runtime service is required.

The local application owns the database file and both roles. Use a private directory. The process that starts the bridge must authorize the scope and role independently of the input stream. Anyone who can open the same database directly is already trusted. Do not expose this entry to untrusted network clients.

## Start a connection

Start the child with three arguments after `--`. Supply a SQLite file, a stable scope, and the role `owner` or `worker`. Keep the same file and scope across restarts.

```sh
node --input-type=module --eval 'import {runLines} from "agentkernel-scheduler/line"; await runLines(process)' -- orders.sqlite shop owner
```

Each frame is a single UTF-8 JSON array followed by LF. Finish writes before closing the pipe. The request limit is 65,536 bytes before LF. Start each connection with `[2,"hello"]` and wait for `[2,"ready"]`. An unsupported version clears negotiation. The first field must be the integer token `2`. Every other field is a string. Put identifiers larger than the safe integer range in strings. Strings preserve Unicode spelling. The SDK maps the commands to [version 2 events](wire.md). Database and transport versions are independent.

## Exchange work

Each request starts with `[2, operation, request, task]`. Append the fields in the table in order. Each successful response starts with `[2, status, request, task]`. Use a fresh nonblank request ID for each new mutation. A retry must carry the original request ID and payload.

| Role | Operation | Appended request fields | Response |
| --- | --- | --- | --- |
| Owner | `submit` | input | `applied` registers work and attempts admission on one shared slot. |
| Either | `read` | none | `missing`, `queued`, or the current state. For a worker, `ready` includes the action ID. |
| Worker | `claim` | action | `start` includes attempt, grant, and input. `resume` also includes the answered question ID and the reply body. |
| Worker | `ask` | attempt, grant, question ID, body | `applied` parks the turn and releases its slot. A read now returns `waiting` with the question ID and body. |
| Owner | `reply` | question ID, body | `applied` answers only the bound question and makes the task eligible for a new grant. |
| Worker | `commit` or `fail` | attempt, grant, result | `applied` settles the turn and releases its slot. A read returns `succeeded` or `failed` with the result. |

Read and claim request IDs correlate responses. The action ID is the single-use key for a claim. A repeated claim returns `stale`. A worker that reconnects and reads `inflight` can retrieve the attempt and grant to reconcile its existing execution. It must never launch again just because the first claim response was lost. Retain effect receipts in the worker. If the outcome is unknown, leave the turn held.

Duplicate accepted mutations return `duplicate`. Changed payloads can return `conflict`. A superseded grant returns `stale`. Malformed or refused requests return `[2,"error",request,code]`, using an empty request field if no ID was decoded. The bridge never treats a transport error as successful execution. Read commands have no delivery side effects. This two-role entry supports question and result retrieval by polling.

## Verify the installed consumers

The [consumer workflow](../../.github/workflows/wire-consumers.yml) creates a single archive, checks malformed inputs, and installs those same bytes into three clean consumer directories. Each compiled client accepts a database path, quantity, and unit price. The workflow checks the result against the supplied numbers and verifies both grants, the question, the answer, and the terminal record in SQLite. Its final job compares the canonical workflow snapshots across languages. Only the isolated Actions workers run the examples in this repository.
