# Publish one task across Git repositories

Use `openPublicationBatch` from `agentkernel-scheduler/workspace` with Node 24. Open a separate SQLite database for the batch. Keep the [workspace managers](workspace.md) and their local Git receipts available across restarts.

## Record the destinations

Give every repository its own checkout and review. The plan fixes the owner, task ID, target branches, checkout instances, order and failure policy. Record any intentional skip with its reason.

```js
import { DatabaseSync } from "node:sqlite";
import { openPublicationBatch } from "agentkernel-scheduler/workspace";

const db = new DatabaseSync("release.sqlite");
db.exec("PRAGMA busy_timeout=30000; PRAGMA synchronous=FULL");
const plan = {
	task: "change-31",
	owner: "editor",
	policy: "continue",
	repositories: [
		{ id: "api", workspace: apiCheckout, target: "refs/heads/delivery" },
		{ id: "docs", workspace: docsCheckout, target: "refs/heads/delivery" },
		{ id: "vendor", skip: "read-only mirror" },
	],
};
const batch = openPublicationBatch(db, plan, {
	current: () => accessForAuthenticatedUser(plan.task),
	workspace: id => managers.get(id),
	approval: (id, review) => decisions.lookup(plan.task, id, review.version),
	fenced: (id, decision) => supervisor.confirmStopped(plan.task, id, decision),
});
```

Keep this database private. Use a task ID unique within it. Supply the original plan when reopening. Changed plans with the same ID conflict. Call publication, recovery, and release outside an existing transaction.

The trusted host returns the current `task`, `owner`, `authorized` flag, and `permissions`. Require `read` for all calls. Give the coordinator `publish` for publication and recovery. Give cleanup workers `release` only after verifying their authority over that checkout. Look up an existing, unexpired decision for the exact ready preview. Never derive an approval from task data.

## Handle partial results

1. Call `batch.publish(["api", "docs"])`. Only named repositories are eligible. The driver processes them in plan order.
2. Check each entry in `batch.read().repositories`. A `published` entry includes the original Git receipt. A `skipped` entry retains its reason. The aggregate `complete` is true only when every entry is published.
3. With `policy: "continue"`, later selected repositories can proceed after a failure. With `"stop"`, any earlier unpublished destination blocks later work, even if the retry list omits it. Intentional skips never block later work.
4. For `conflict`, inspect the listed paths in the retained checkout. Commit the resolution and obtain a fresh review. Check a `stale` version against the current target and candidate. For `failed`, correct the reported cause.
5. Retry the repaired repository with `batch.publish(["docs"])`. Confirmed targets remain untouched.

Git commits each target and its receipt together. The repositories commit separately. The driver never rolls back a confirmed repository on another repository's failure.

## Recover an unknown publication

Call `batch.recover()` after a crash. An `unknown` entry retains the exact attempted grant and preview privately. Recovery checks the original Git receipt, even after the grant expires. It does not issue a merge. A missing or unreadable receipt alone leaves the entry unknown.

With `continue`, an unavailable repository leaves its own entry unknown while recovery checks later repositories. With `stop`, recovery stops at the first unresolved target. A revoked authorization stops both policies immediately.

Only return true from `fenced` after independently verifying that the original publisher and its Git children can no longer update the branch. The driver checks the receipt again. An absent receipt then yields `failed` with code `not-published`. A separate publish call still needs a valid decision.

## Release a checkout

After the host confirms the original pane and all writers stopped, call `batch.release("api", { instance: apiCheckout.instance, stopped: true })`. Each confirmed repository uses its own workspace archive. Unpublished, mismatched, active, or dirty checkouts stay in place. Close the workspace managers and the batch database when finished.
