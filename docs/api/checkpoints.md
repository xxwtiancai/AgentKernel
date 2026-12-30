# Recovering nested workflow items

Use `openCheckpoints` for one [claimed workflow step](flows.md) with independent nested items, ordered questions or a named barrier. It uses the same SQLite connection, workflow actor and authority as `openFlows`. The flow owns routing, cancellation, claims and publication. The checkpoint records partial progress under an existing claim.

## Two items and one interruption

This example keeps a durable intent together with a question. The caller supplies the authenticated worker and a synchronous SQLite connection. The worker has claimed a step in version `1` with a `ready` route.

```js
import { openCheckpoints } from "agentkernel-scheduler/sqlite";

function prepare(db, ticket, currentActor) {
  db.exec("CREATE TABLE IF NOT EXISTS review_intents (k TEXT PRIMARY KEY, item TEXT) STRICT");
  const round = openCheckpoints(db, "editorial").attach(ticket, {
    version: "1",
    outcome: "ready",
    channels: { reviews: "collect" },
    branches: ["intro", "methods"].map(item => ({
      path: [
        { state: "chapter", visit: 1, item },
        { state: "review", visit: 1, item: "language" },
      ],
      interrupts: item === "methods" ? [{ id: "note", type: "string" }] : [],
    })),
  }, currentActor);
  for (const work of round.read().ready) {
    round.record(work, ({ key, next, path, history }) => {
      const chapter = path[0].item;
      if (next) {
        db.prepare("INSERT INTO review_intents VALUES (?, ?)").run(key, chapter);
        return { chapter, prompt: "Add a review note" };
      }
      return { reviews: { chapter, note: history[0]?.value ?? null } };
    });
  }
  return round;
}
```

Save the ticket and pass `currentActor` as a function that rechecks the authenticated worker. To recover a lost ticket use `flows.lookup(address, actor)`. Keep the original plan, version and interrupt order available. Reopen with the same scope and pass the same `FlowOptions` to both stores when using an independent writer authority.

Attaching reserves the claim for this round. The original worker can still look it up after a restart. While it is attached, only `round.finish()` can settle the claim. Direct `flows.complete` and release via `flows.reconcile(ticket, "not-started", actor)` fail even after all branches are staged. An exact replay of a committed report returns `duplicate`.

Call `prepare` once and show `round.read().waiting` only to authorized recipients. After checking the source and its permission to answer, pass the original request and the new value to `round.resume([{ ...request, value: note }])`. Call `prepare` again to process the newly ready segment. When all paths are staged, `round.finish()` commits the report to the parent flow. Read the published result from `flows.read(run).outputs` after the parent barrier passes.

## Replay and limits

- Every nested frame includes a state, a positive visit and a stable item ID. Use a fixed item ID for a named step. Keep the same declaration order through recovery. The segment key binds the flow ticket, full path and ordinal. Changing a version, path, question order or merge rule under a live checkpoint fails.
- `record` executes its synchronous callback in a SQLite transaction. With `next`, return the JSON request body. After the last answer, return a record of channel writes. A throw rolls back both the local writes and that segment. Retrying an already recorded segment returns `duplicate` without invoking the callback. A process may die after any committed segment. Reopen and use `read().ready` to find the remaining work.
- `resume` checks the whole batch before committing any answer. A different answer for a consumed request, a foreign target or a mismatched type fails. Matching retries return `duplicate`. An interrupt is an input request. Approval and sender verification stay with the host.
- `single` rejects a second writer. `collect` orders values by branch declaration, independent of completion time. Staged values stay private until explicit finish and successful flow publication. A failed or cancelled flow cannot publish them. A finished checkpoint belongs only to its original claim and cannot unlock a later visit or serve as a new execution.
- Declare a `single` channel for every required primitive in the parent step's `resultFields`. Each branch checks the values it writes. The final branch must leave all required fields present. A type error or missing field rolls back that segment's local writes and keeps the successful siblings staged for retry.
- Keep callbacks short and use only the same database for writes. An outer rollback still undoes nested writes. Dispatch external actions after the outermost commit, using the saved intent key for reconciliation. A crash gives no permission to repeat an uncertain remote effect. Follow the [workflow watermark rules](flows.md#recovering-an-interrupted-claim) after each outer commit, including partial progress. To abandon an unfinished round, cancel the parent flow and reconcile outstanding intents.

The installed-package [checkpoint tests](../../tests/store/checkpoints.test.mjs) cover the local driver cases for M13.1 and M13.5, P52.S/C/R, P52.E01–E03, P52.U02, P57.R and P57.E03. These are [behavioral requirements](../architecture/coordination/coverage/p44-p63.md) and a [named barrier requirement](../architecture/coordination/coverage/routes-frameworks.md). The tests exercise AgentKernel's synchronous SQLite entry. Upstream integrations, asynchronous durability policies and remote effects need separate evidence.
