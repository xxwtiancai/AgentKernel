# Subscribe to completed work

Use the [managed domain](v2.md) to send completion notices to another
member. Give the authenticated subscriber permission to observe the
source in the [current roster](membership.md). Include that roster in
every decision and claim.

## Register a subscription

Send a version 2 event as the subscriber. The event ID deduplicates a
command. The subscription ID names the rule until cancellation.

```js
const watch = {
  schema: 2,
  scope: "build",
  actor: "reviewer",
  id: "begin-notices",
  fact: {
    kind: "subscribe",
    id: "release-watch",
    source: "builder",
    mode: "continuous",
    outcomes: ["succeeded", "failed"],
    limit: 2,
  },
};
const decision = decide(state, watch, reviewerFacts);
```

Use `once` for the first matching terminal outcome. Use `continuous`
to observe later completions. Choose one or more distinct outcomes from
`succeeded`, `failed`, and `cancelled`. Set a positive batch limit.
The subscriber cannot observe itself. Two active subscriptions for the
same members cannot overlap in their choice of outcomes.

A subscription follows the named source and subscriber instances and
generations. A same-name replacement cannot inherit earlier notices.
The domain records completions of top-level tasks. Children contribute
through the parent result. A recipient who already receives the original
result gets no extra copy.

## Deliver a batch

Submit an authorized host tick to flush pending notices. A batch
contains adjacent successes for one subscription. Failures and
cancellations remain separate. A question, approval, handoff, stop,
or other user input starts a new batch. Sending a notice never answers
a question or resolves a gate.

Each notice is a `note`. Its body is a JSON array with the original
task ID and outcome for each item. Where present, `attempt` and
`message` identify the execution and original result. Read the
underlying result only through an authorized host operation.

Queue or steer the notice when the endpoint supports that route.
A wake-only endpoint needs an idle target and delegation permission
from the source. The existing scheduler admits that turn under the
same capacity rules as any other work. Completion of a notice turn
does not create a completion notice. Offline and held recipients
retain pending work until a later tick.

## Cancel a subscription

As the same authenticated subscriber, send a fresh event with the
fact `{ kind: "unsubscribe", id: "release-watch" }`. The domain
suppresses pending notices and withdraws unclaimed actions. An
already claimed action still requires host reconciliation. Recheck
permissions immediately before each external effect.

The optional `subscriptions` field in the domain snapshot keeps the
rules and batches. Persist it with the graph and execution receipts.
Only the scheduler's normal receipt path confirms delivery.

## Stop a source task

Stopping a finished task preserves its result and suppresses its
outstanding notices. The next tick can issue a smaller batch for the
other results. It keeps their original result IDs and uses a fresh
notice ID, so a late receipt cannot consume the replacement.

If the original batch may already have reached the recipient, the
replacement waits for the original action's receipt. Acceptance
suppresses the replacement. A confirmed rejection allows the remaining
items to be sent. Unknown delivery leaves the batch pending with
`awaiting` set to the original action ID. Reopening the store or
authorizing a retry cannot establish that the prior delivery failed.
