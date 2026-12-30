# Orca L1 Run mail

This adapter changes which messages enter a fresh, unfiltered Run delivery. It targets [Orca 8a238481](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea). The host still checks the current reader in its own SQLite transaction. It owns delivery IDs, replay, acknowledgments, read flags, question custody, rebinding and dispatch. The existing audience-specific selectors, peer attachments, Dispatch mailboxes and peeks stay native.

## Integration

Apply [mailbox.patch](mailbox.patch) at the root of the pinned Orca checkout. Copy [mailbox.ts](mailbox.ts) to `src/main/runtime/orchestration/db/messages/agentkernel-mail.ts`. Import the installed public SDK in the trusted host. An application that uses the original path needs no runtime SDK import.

```ts
import { selectMail } from "agentkernel-scheduler/v2";
import { changeMailPolicy } from "./orchestration/db/messages/agentkernel-mail";

const binding = { runId: run.id, consumerGeneration: run.consumer_generation };
let revision = changeMailPolicy(db, binding, 0, {
  version: 1, mode: "shadow", order: "priority", select: selectMail,
});
revision = changeMailPolicy(db, binding, revision, {
  version: 1, mode: "managed", order: "priority", select: selectMail,
});
revision = changeMailPolicy(db, binding, revision, null);
```

Call the switch between transactions on the serving Orca database object. Supply the binding from Orca. Keep these controls out of agent input. Only the process holding the current consumer generation may serve new checks. On startup configure the local switch before serving that Run. The switch is process-local. Deployments with multiple active writers for the same generation need an additional shared authority before enabling this integration.

The observer sees only metadata projected from the native result. A full page gives no proof about unseen rows, so it reports incomplete. It never queries the mailbox to fill gaps. The managed path reads the complete eligible metadata in place of Orca's indexed limited query. AgentKernel selects the batch and returns IDs in arrival order. A failed selection aborts the native write. The adapter never retries the same operation with a second policy. After handover, bind the successor generation before using managed selection. A mismatched active binding refuses fresh claims. A previously issued delivery replays from Orca even after disabling the selector.

## Hosted verification

The [workflow](../../../.github/workflows/orca-local.yml) builds the pinned SDK archive and uses Orca's locked workspace packages. [run.sh](run.sh) verifies the upstream sources and [MIT license](../../../licenses/orca-MIT.txt). It runs the unpatched service first, then checks disabled, shadow, managed priority and managed FIFO copies of the same closed seed. The final step reverses the patch and compares the file to the original. Each mode runs three times.

- **OR08 and M19.5.** The real `orchestration.check` method consumes two pages. FIFO and priority must disagree on the first 50 of 53 messages. Independent SQLite receipts must match the returned message IDs. A separate Run's mail stays unread.
- **F12.** Disable the policy between claim and acknowledgment. An outstanding delivery must replay under its original ID. A failed take must roll back. After a successful disable, new urgent mail goes ahead of ordinary mail even in the FIFO experiment.
- **F13.** A separate process loads the original Orca database bundle and claims a delivery. Pause it with SIGSTOP, verify its state in procfs, rebind the Run and reserve the replacement. After SIGCONT the old reader's acknowledgment and next claim must both fail. Only the new reader can complete the delivery.
- **F14.** The same workload leaves a task ready alongside question mail. The real native dispatch handler creates one Dispatch. Check SQLite writes, ID allocations, crew notifications and terminal calls. Disabled and shadow must also preserve the native SELECT count.

The test uses the upstream service and method handlers with a fixture coordinator, a real process and file-backed SQLite. It does not launch a terminal worker or use a remote endpoint. Dispatch remains native throughout this local mailbox trial. Full independently switchable dispatch, CLI and terminal behavior, cross-device authority and the [B4 L2 comparison](../../../docs/architecture/coordination/coverage/orca.md#replacement) remain separate. This path introduces a full unread metadata scan. Retain the scan and adapter costs when evaluating migration.
