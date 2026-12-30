# Durable workflow checkpoints

Use `openFlows(db, scope)` from `agentkernel-scheduler/sqlite` with a Node SQLite connection. The caller owns the database, clock, authorization and actual executor. It can commit initiation inside another transaction. A worker can claim only after the outer transaction commits.

```js
import { DatabaseSync } from "node:sqlite";
import { openFlows } from "agentkernel-scheduler/sqlite";

const db = new DatabaseSync("reviews.sqlite");
const flows = openFlows(db, "work");
flows.define({
  id: "review", version: "1", initial: "inspect",
  states: {
    inspect: { id: "inspect", worker: "reviewer", items: ["source", "tests"],
      on: { accepted: { next: "approval" } }, onError: { terminal: "failed" } },
    approval: { id: "approval", worker: "owner", approval: true,
      on: { approve: { terminal: "done" }, reject: { terminal: "failed" } } },
  },
});
flows.start({ id: "change-7", workflow: "review", version: "1", input: { revision: "7" } });
const snapshot = flows.read("change-7");
```

Each pending address identifies one version, state, visit and item in a run. Call `claim(address, actor)` with the authenticated principal, instance, generation and current authorization. The owner of a human decision also needs independently established human identity. Keep the ticket and effect receipt together in the executor. Only a fresh claim authorizes execution.

Pass the same ticket, an ending and the current verified actor to `complete`. For instance, a review can finish with `{ ending: { outcome: "accepted" }, output: { revision: "7" } }`. Technical errors, timeouts and skips use `engineResult`. They cannot use the business wildcard. A replay is accepted only when both the actor binding and submitted report match. Use plain JSON values. Optional `inputFields` and `resultFields` specify required primitive fields.

All items of a step must agree on the outcome. Staged results stay private until the barrier. A review can select a prior collection with a next-state route and pass a nonempty `redo` array naming only the items to replace. Other committed items remain available. A failed step cannot publish staged data. Reopening the store uses the original definition. A changed definition needs a new version.

A cancelled run retains evidence of outstanding claims and rejects late publication. The execution host remains responsible for stopping processes and reconciling any outstanding effect. A crash does not authorize another claim. An executor that has retained the original ticket can settle the observed result after reopening. This initial checkpoint API covers named steps and parallel items within one run. Separate child-run scheduling, scoped attachments and remote handover have their own acceptance requirements.

## Recovering an interrupted claim

If the result of a claim is lost, call `lookup(step, identity)` using the same independently authenticated actor, instance and generation. The returned ticket identifies the outstanding effect. It does not grant a second start. Use the observed external receipt to complete that ticket. If execution is uncertain, `reconcile(ticket, "unknown", identity)` keeps it held. Only the trusted host may pass `"not-started"` after proving nonexecution and fencing late starts. This releases the old key. The next claim issues a new key.

When restoring backups or handing a database to another writer, open the workflow scope with an independent `authority()` callback returning the active writer generation and the minimum committed revision. Persist the latest `watermark()` outside that backup after each outer commit, before issuing an external effect. Reject a restore behind that position. A new generation must start at the exact independently verified revision. An already-open writer is checked against live authority on use. Omitting this option is suitable only for a single database without independent restoration or writer transfer.

For a parallel stage, conflicting business outcomes close the run with a failure and preserve the individual reports for duplicate detection. A transition to a failed or cancelled terminal never publishes the current staged outputs. A bounded return route can redirect a request for rework to its loop-limit target without reopening the previous collection.

To release a known unstarted operation, configure `verifyNonexecution(ticket)` on the host when opening the store. This synchronous check must verify both the exact operation and the independent nonexecution evidence. A worker's own statement or a process exit alone cannot release the claim. If the host has no way to verify nonexecution, leave the claim held.
