# Managed Paseo operations

The G2a checks use a pinned Paseo host and separate application storage.
The native scheduler still owns unrelated work. See the
[evidence ledger](../../../docs/architecture/coordination/evidence/v2/README.md)
for exact versions and unresolved gates.

| Operation | Code | Host boundary |
| --- | --- | --- |
| Delegate a schedule pause | [Plugin and controller](live/README.md) | The daemon owns user authentication and the schedule. The plugin stores the delegation in its assigned data directory. |
| Reopen creation after a disconnect | [Workspace adapter](creation/README.md) | The host owns the workspace and its creation receipt. The adapter namespaces the original key. |
| Deliver queued work | [Receipt bridge](receipts/README.md) | The native queue owns delivery. The kernel claims the permit and preserves uncertainty across receipt loss. |
| Evaluate an approval | [Permission scope](permissions/README.md) | The host supplies the authenticated caller, target lineage and allowed tools. The gate checks assignment and invocation. |
| Associate a report | [Report binding](reports.mjs) | The host supplies the actual receiving instance, request, accepted input and artifact bytes. Only the report body may originate with a model. |
| Collect results and recover notifications | [Review plugin](review/README.md) | The current authorized owner receives the stored result through a device session and acknowledges an independent notification. |

## Report an item on a shared thread

Use `openReports(db, scope)` on the same application-owned Node SQLite
connection as `openStore(db, scope)`. Never pass the daemon's internal database.

1. Claim the start at the execution boundary. Before a provider can
   receive it, call `reserve` with the original instruction, operation,
   authenticated account, authority epoch, source and immutable artifact
   bytes. The message ID comes from the same function as the queue bridge.
2. The native sender owns the transport acknowledgement. Preserve the exact
   subset accepted by the provider. Do not create another queue consumer.
3. For a Codex dynamic tool, pass the actual connection, thread, turn,
   request, call, input records, message subset and verified artifact to
   `bindCodex`. Get the user item from the raw app-server event, before
   [text fallback](codex-input/README.md). A partial transcript cannot
   prove that a turn has a single input. Multiple input records, missing
   client IDs and inconsistent tool arguments leave the call unbound.
4. Call `report` with that trusted caller, the same payload and fresh
   authorization facts. Recheck the artifact before settlement. Replays
   preserve the previous decision. Retain the grant until the executing
   host confirms actual release.

`accept` is a privileged host operation for a transport that already
supplies verified per-item invocation evidence. Do not expose it as
a model tool or use identifiers copied from prompt text. A plugin that
only receives agent identity and message text lacks that proof.

The [contract tests](reports.test.mjs) supply the trusted side of the
boundary. They verify rejection and state changes with real SQLite.
Only a separate native run can demonstrate how those facts were obtained.
