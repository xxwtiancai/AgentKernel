# Send reminders without consuming inbox messages

Use `openNotifications` on the [SQLite host store](sqlite.md). Open separate handles for the recipient's authorized devices. Use a single workspace per scope. The host owns each synchronous connection and the device transport.

## Connect a device

```js
import { openNotifications } from "agentkernel-scheduler/sqlite";

const notices = openNotifications(db, scope, {
	batchSize: 5,
	intervalMs: 30_000,
	current: () => ({
		device: authenticatedInstallation(),
		facts: currentMemberFacts(),
		permissions: permittedNoticeActions(),
		connected: hasLiveConnection(),
		consent: allowsNotifications(),
		routes: visibleTaskPanes(),
	}),
	verify: reference => deviceReceipts.readVerified(reference),
});
```

Supply the same `store` options as `openStore` for pooled or migrated scopes. Bind the roster to the domain before reading. Use the active member's `instance` and `memberGeneration` in `facts` on both devices. Each device has a distinct `installation` and a generation. Advance the device generation on replacement. Bind `facts.namespace` to the authenticated connection. Each connection has its own request IDs and receipts. Connections on one installation share mute settings, rate limits, and reservations for the same message. Get these facts from the authenticated host on every call. Keep authorization independent of incoming links.

Grant `view` for inbox metadata. Grant `notify`, `mark`, `focus`, and `mute` separately. For each visible destination, supply the task ID, attempt ID, pane ID, and pane instance. Include only destinations that this member may open in the current workspace. A new pane at the old position needs a new instance.

## Read and mute

`view().unread` follows the shared [inbox](inbox.md), including quarantine, subscription access, and member generation. The view contains no message bodies. Reopen or refresh the view to see a read on another device. Pass the exact displayed links to `mark(links)`. A rejected link prevents the entire update. New messages that arrived during the read stay unread.

Call `mute(view.settings, true)` with the settings returned by the latest view. A stale preference fails. Refresh before changing it again. Muting affects only this installation. Consent and connectivity are separate host decisions.

## Send and reconcile a batch

1. Call `take(request)` outside any transaction. Use a new request ID for each new action.
2. If you get a display action, keep the complete action with its request ID. Check the live device and its consent before sending. Send only the authorized metadata. The host controls the actual presentation.
3. After the device records a result, call `record(request, reference)`. The verifier must retrieve an immutable record containing the exact `action` and its `outcome`. Return `undefined` when no evidence exists.
4. After an interruption, read `view().pending` on the original connection. Call `inspect(request)` for the original action, including the exact batch and request ID. Use that copy only for reconciliation. The host still needs current permission and access to the original links.
5. Query the receiver by installation, member, connection, and request ID. If the receiver confirms that delivery never started, have it fence the old action before recording a `rejected` receipt. Absence alone keeps the messages reserved. A repeated request never issues another action. After a proven rejection, call `take` with a new request ID.

The batch uses mailbox priority for selection and arrival order for presentation. The interval starts when the host reserves a batch. `view().nextAtMs` gives the next eligible time. An `applied` display receipt suppresses repeat display on this installation. Reading, confirming mail, and answering a question are separate operations.

## Open a reminder

After the layout loads, call `focus(request, link)` with the exact link. An inbox note opens the member's inbox. A task link also needs its original attempt and a unique live destination. A changed target returns `stale`. Keep the previous selection if focus fails. Use a fresh request for an explicit second tap.

Record the observed focus through the same verifier. Only a confirmed focus under current `focus` and `mark` permissions marks that message read. If the pane changed before the receipt arrived, `record` settles the old action as `stale` and leaves the message unread. A repeated receipt cannot mark it later. The operation never approves a tool, answers a question, or dispatches work.

Call `close()` when the device disconnects. Keep the SQLite file, device receipts, and original request IDs for recovery. Restore the entire database under host fencing. A domain-only snapshot omits device preferences and reservations. The host must reconcile them before enabling delivery.
