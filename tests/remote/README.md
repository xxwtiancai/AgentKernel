# Disconnected execution on separate hosted runners

The [remote handoff workflow](../../.github/workflows/remote-handoff.yml) exercises the installed SDK over a signed, asynchronous GitHub Actions artifact exchange. The workload is [a synthetic ledger](orders.tsv). One control returns its report directly. For the other three requests the receiver observes a committed result on an independent SQLite connection, kills the original writer, reopens the inbox under the next connection generation and retrieves the report by its original operation.

| Job | Accountability |
| --- | --- |
| Dispatch | Pack the SDK once, store the sender's outstanding operations in SQLite and sign the four request records. The sender has no live receiver inventory yet. |
| Receive | Verify the SDK and request signature. Confirm the explicit authorized target using actual worker resource measurements. Independently aggregate payments and refunds, then record each process start, exclusive result file and receipt. Reject conflicting requests and stale generations. |
| Recover | Verify the responses, effect journal, process interruption records and the original sender database. Reconcile each operation, reject changed pairings, replay the same receipt and check a late failure. Compare each output with literal expected CSV bytes. |

Each job checks the observer against altered inputs before running the workload. The workflow passes sender and receiver public-key fingerprints separately as job outputs. Signing keys live only in the creating process. The SDK archive digest and workflow run, attempt and source revision must match. Rerun all jobs together for a fresh trial.

Every exercise process runs as the unprivileged runner user in a fresh network namespace with a small environment. Only the Actions steps transport the test files. Distinct hashes of Linux boot IDs identify the runner instances. Logical pairing uses the workflow role and run ID. It does not assert a pre-existing physical device identity.

The recovered artifact contains `verdict.json` and the reconciled caller database. Inspect the receiver artifact for `starts.jsonl`, `effects.jsonl`, `interruptions.jsonl`, the signed responses and each generated CSV. Timing covers local work per stage. No cross-machine latency is inferred. This check covers loss after commit. Live SSH, simultaneous network partitions, replacing an active writer on another host and recovery of effects without an outcome receipt require separate tests.
