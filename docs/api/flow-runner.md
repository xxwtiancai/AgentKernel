# Check a scheduled run before dispatch

Use `runFlowPreflight` with [openFlows](flows.md) and a [direct process session](process.md). Give the check its own machine principal and workflow state. Only a successful check can enable the next state. Keep scheduling, client startup, and model retry accounting in that next state.

## Define the check

Use an explicit `passed` outcome. Route skips and dispatch failures to separate terminals. For example, this definition checks each scheduled order before it reaches the issuer.

```js
import { DatabaseSync } from "node:sqlite";
import { openFlows, runFlowPreflight } from "agentkernel-scheduler/sqlite";
import { createProcessSession } from "agentkernel-scheduler/process";

const db = new DatabaseSync("orders.sqlite");
const flows = openFlows(db, "store");
flows.define({
	id: "orders", version: "1", initial: "check",
	states: {
		check: {
			id: "check", worker: "checker",
			on: { passed: { next: "invoice" } },
			onSkipped: { terminal: "done", reason: "skipped_precheck" },
			onError: { terminal: "failed", reason: "dispatch_failed" },
		},
		invoice: { id: "invoice", worker: "issuer", on: { issued: { terminal: "done" } } },
	},
});
flows.start({ id: "order-42", workflow: "orders", version: "1", input: { limit: 80 } });
```

## Run a trusted check

Choose the executable and its working directory on the host. Use a read-only check that leaves no descendants. The host must provide any necessary isolation. The process receives the stored run input and a binding for this exact step and claim.

A passing check returns a bound `result` frame with boolean `true` and exits with code 0. A check can return `false` to decline the work. The [test worker](../../tests/store/flow-runner-worker.mjs) also demonstrates a bound failure.

```js
const command = createProcessSession({
	id: "checker", command: process.execPath, args: ["/opt/orders/check.mjs"],
	cwd: "/opt/orders", transport: "pipe", timeoutMs: 5_000,
});
const [step] = flows.read("order-42").pending;
if (step?.state === "check") {
	const result = await runFlowPreflight(flows, step, {
		command, current: () => host.currentWorker("checker"),
		outerTimeoutMs: 8_000, stopWaitMs: 2_000,
	});
	host.record(result);
}
await command.close();
```

Supply the authenticated actor through `current()`. Its principal must equal the command's session ID. The runner checks the actor before the claim, before launch, and at settlement. Human approvals require a separate path.

If you configured a workflow authority, provide `protect(position)`. Persist the committed position independently and return `true` synchronously. The runner calls it after the claim and after completion. If persistence fails, stop dispatch and verify the current position and original ticket before recovery.

## Interpret the result

| Status | Evidence and effect |
| --- | --- |
| `passed` | The bound positive reply and exit arrived in time. The workflow receives the `passed` outcome and `{ passed: true }`. Read the next pending address before dispatch. |
| `skipped_precheck` | A negative reply, command failure, or command timeout with confirmed exit takes `onSkipped`. |
| `dispatch_failed` | Launch failed before a child started, or the outer deadline elapsed. A running check receives a stop request. A confirmed exit permits `onError` even if the child returned a late pass. |
| `unknown` | A missing reply after exit 0, an unbound receipt, or an unconfirmed stop leaves the original claim held. Verify it with the host before reconciliation. |
| `unavailable` | This address has no fresh claim. The runner did not launch a check. |

The outer deadline includes claim and launch time. The process session checks the monotonic deadline again immediately before launch. If the event loop was busy until the deadline, the receipt records `launch_deadline` with no PID. The workflow takes `onError`.

For an active check, the runner waits up to `stopWaitMs` for exit evidence after the deadline. The default wait is 2,000 ms. A command timeout that already triggered termination retains its own classification. The runner controls the direct child only.

Keep the returned ticket and process receipt for audit. After a crash, use `flows.lookup` with the original address and actor. Never use a recovered ticket for another launch. A cancelled or revoked run cannot publish the result. This helper covers the machine preflight step. Manual launch policy and client authorization belong to the host.
