# Paseo · two jobs, one reviewer

Two jobs send the same instruction to the same Paseo agent. The second result
arrives first. Each report names its attempt, so the host can tell which job
finished without interpreting the last chat message.

This example targets [Paseo v0.22.4](https://github.com/getpaseo/paseo/releases/tag/v0.22.4).
It uses the server plugin SDK and the existing Paseo session. It does not
install a plugin, start a daemon, open sessions or change provider settings.

## Host integration

1. Call `attachReports(server, enabled, recordReport)` from a server plugin.
   Allow only approved interactive sessions. The
   [session hook](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/plugin/src/server/lifecycle.ts#L162-L190)
   skips disabled tools, history reads and name collisions. Save its returned
   cleanup function. Only dispatch to a session known to have this tool.
2. Use `admission: "host"`. Submit a job, commit an `admit` event with the
   host's grant, then claim the start in the host transaction. Check the
   current attempt, owner epoch, stop flag and authorization. Save a unique
   [Paseo message ID](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/client/src/daemon-client-core.ts#L719-L731)
   for this action. Resolve the exact message IDs attached to this start or
   resume, authorize their content and include it in the instruction.

   ```js
   const fact = await queueTurn(paseo, claimed, { messageId, text: approvedInstruction, attached });
   if (fact) await host.recordReceipt(fact);
   ```

   Use the authorized caller's client. [Paseo send](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/client/src/index.ts#L1327-L1329)
   resolves to void. Keep the action in flight until further evidence arrives.
   On transport failure, commit the unknown receipt as the host. Never assume
   the work was rejected or send it again on a timer.
3. The reviewer calls `ak_report` with the supplied attempt ID, grant ID,
   outcome and immutable result reference. In `recordReport(agent, report, build)`,
   authorize the [calling agent](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/plugin/src/server/agent-tools.ts#L6-L36),
   scope, attempt and result reference. Call `build(snapshot)` to produce the
   event for this turn. Check its stable ID and commit the decision atomically.
   Resolve only after commit or a verified duplicate.
   A separate `release` needs evidence that the turn ended.
4. To disable, stop dispatching and reconcile outstanding attempts. Call the
   cleanup function and refresh sessions already opened with the tool.

The [host contract](../../docs/architecture/coordination/integration.md) describes
transactions and retries. The sample does not supply a database or grant the
plugin authority over provider-internal subagents.

## Isolated checks

The [recovery test](recovery.test.mts) uses the [SQLite host](../../examples/sqlite/README.md)
to exercise two reviews, handoff and restart. The peer and recovery tests
load the real client handles, lifecycle registration and tool factory from
Paseo 0.22.4. Only the [test fixture](sdk-fixture.mts) uses its internal
exports. The daemon response, session-open event, credentials and identities
are simulated. The network transport never connects. The separate adapter
tests use just the AgentKernel package.

In a disposable Node 24 consumer with both `integrations/paseo` and `examples/sqlite`
copied over, set `AGENTKERNEL_TGZ` to the AgentKernel package archive.
The install needs registry access. The tests need no credentials or service.

```sh
npm install --ignore-scripts --no-save --package-lock=false --no-audit --no-fund \
  "$AGENTKERNEL_TGZ" @getpaseo/plugin@0.22.4 @getpaseo/client@0.22.4 \
  @getpaseo/protocol@0.22.4 zod@4.6.7 react@19.2.3 typescript@5.9.3
./node_modules/.bin/tsc --noEmit --allowJs --strict --skipLibCheck \
  --module NodeNext --target ES2022 integrations/paseo/report-tool.mts
node --test integrations/paseo/*.test.mjs integrations/paseo/*.test.mts
```
