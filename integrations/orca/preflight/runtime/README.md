# Orca service preflight

The G6a service check extends the [original database comparison](../README.md).
The [Actions job](../../../../.github/workflows/orca-preflight.yml) checks out
[Orca 8a238481](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea),
uses its frozen workspace dependencies and runs its test environment with
Node 24.16.0. The job adds one test file to a temporary source copy.
It leaves the production modules unchanged.

## What the test calls

The test constructs OrcaRuntimeService and registers a real file-backed
OrchestrationDb with its crew service. The native request schemas and
access-checked handlers receive an in-process coordinator session bound
to the fixture Run. The task list request goes through RpcDispatcher.
The fixture supplies the session identity after authentication.
The trace cannot establish login, CLI transport or peer permissions.

| Operation | Independent observation |
| --- | --- |
| OR01 taskCreate with a missing prerequisite result | An independent SQLite reader sees a pending review and a ready dependency. |
| OR04 dry run | The RPC returns a preview. No dispatch row, terminal prompt or new identifier appears. |
| OR04 early attempt | The handler refuses the task as unstartable. The mailbox still contains unread progress. |
| OR01 taskUpdate | Completing the prerequisite makes the review ready. |
| OR04 context-only dispatch and repeat | The first call records one Dispatch for the review terminal. The repeat fails. The terminal prompt writer receives no call. |
| taskList | The dispatcher returns the same task and assignee as the SQLite reader. |

## Comparison and limits

For this case A1 equals A0. Orca already handles the operation.
The [grader](grade.mjs) first rejects missing and corrupted observations.
The job runs the native service before installing the verified G1 archive
in a separate consumer. A second service instance opens a copy of the same
closed seed database. Both runs take the same observations. Only the second
run passes the dependency facts to the public readiness decision.
The observer receives no connection, address resolver, or task status.
The grader compares the response, row counts, queue state, SQLite changes,
last insert ID, allocation count, crew events and terminal call count.
It excludes generated IDs and elapsed time. Times and process peak RSS
are diagnostics for this one run.

The context-only path forbids sending a prompt. It does not prove a
successful terminal injection, actual worker launch, model collaboration
or remote delivery. K01, K02 and K04 receive narrow evidence. The
[remaining K responsibilities](../README.md#remaining-authority-checks),
U01, L1, L2 and the B4 cost comparison remain open. The original build
continues to own each decision. Removing the observer restores plain A0.
No real takeover or rollback occurs here.
