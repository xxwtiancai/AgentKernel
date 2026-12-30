# Managed Paseo review pair

This host bridge runs the [G2 step 6](../../../../docs/roadmap/test-spec-agentkernel-v2.md#live) review requests on Paseo 0.23.1. It uses the same reviewer and operands as the [native pair](contract.md). It requires two real non-service accounts with `workspace.write`. The owner socket on 0.22.4 lacks this account contract.

## Install for the isolated job

Pin the scheduler to `49fdab3331d51c89bc33627dd9fe17b882e99c15`. Verify the [G3.14 archive and plugin digests](../../../../docs/architecture/coordination/evidence/v2/README.md#g3-exit). The host and plugin need the same SDK. The bridge writes the pinned plugin's private `review_inbox` envelope for a verified Claude Code turn. Recheck this schema on every package upgrade.

After extracting the plugin to `packages/server/managed/review`, copy this directory to `packages/server/handoff`. Run `node --test handoff/native.test.mjs handoff/managed.test.mjs` in the isolated server directory before starting the paired job. These tests use synthetic protocol observations and the installed SQLite channel. They provide no live client evidence.

## Run the pair

1. Use `openManaged(join(home, "plugin-data", "ak-review"), scope)` in the host controller. Use the active installation's `review.scope`. Open a fresh scope for each trial. Call `close()` before reopening the same directory and scope after an interruption.
2. Read each account from the corresponding authenticated client's live `getAccessStatus().currentAccount`. Give the first ticket the preauthorized peer's ID as `successor`. Pass both [native ticket declarations](contract.md#operations) to `register(account, requests)`. Omit the native message IDs. Use the returned tickets, which include the kernel's `messageId`, `action`, `attempt` and `grant`. Registration commits both tasks and both grants together.
3. Call `claim(account, ticket)` before each submission. Only `"applied"` permits a send. An interruption between claim and send requires queue reconciliation. On `"duplicate"`, keep the original key and do not send again.
4. Submit via the authenticated owner's `invokePluginRpc("ak-review", "review.control", { op: "dispatch", action: ticket.action })`. Check the returned message ID and `"submitted"` status. The daemon makes the actual execution claim at admission. Interleave an ordinary user message through the native queue. Keep its input and output outside the two review records.
5. Verify the provider frames, replay UUID, client process, session, turn and independent model meter. Call `capture(ticket, identity, output, sender)` with the [paired controller](../pair.mjs) observation and the matching `ak:sender` frame. The bridge binds the original account and artifact to the physical invocation in the same transaction as the accepted delivery and the captured reply. The reviewer can finish both turns before either account collects a result.
6. Use the original owner's `review.control` with `{ op: "collect", message: second.messageId }`. Repeat to check `"duplicate"`. Call `release(account, second.messageId)` after settlement. Transfer the first ticket with `{ op: "handoff", task: first.task, epoch: 0 }`. Verify that the previous owner cannot collect it. Collect it as the successor. Use the successor's account for `release`.
7. Interrupt the daemon after the result commits and before reading the first notification. Reconnect both devices. Verify their account identities and the active scope. Repeating collection and release after a committed result must preserve that result. The bridge's `inspect(account, messageId)` reports the task, current owner, epoch, artifact digest and status. Completed entries include the notification ID and result.
8. Read each device's `review.next` with `{}`. Save the returned `item` on the recipient device under its ID. Call `review.ack` with `{ id: item.id }`. Check the repeated acknowledgment and empty queue. Record the independent receipts and compare both devices' outputs against the expected artifact and owner. Keep a separate no-fault run with identical inputs.

Every device command uses the plugin's authenticated RPC. The trusted host owns `register`, `claim`, `capture`, `release` and `inspect`. Keep the controller and its database outside the editable model worktrees.
