# A2A remote tasks over HTTP

Use `openA2A(db, options)` from `agentkernel-scheduler/a2a` with a synchronous SQLite connection and an independently authorized endpoint. The host keeps the connection and credentials. The client uses Node's built-in HTTP transport.

The wire contract is the [A2A v1.0.1 release](https://github.com/a2aproject/A2A/releases/tag/v1.0.1). It uses [HTTP+JSON, section 11](https://github.com/a2aproject/A2A/blob/v1.0.1/docs/specification.md#11-httpjsonrest-protocol-binding) and the [published messages and task states](https://github.com/a2aproject/A2A/blob/v1.0.1/specification/a2a.proto). The protocol header and interface version are `1.0`. A server advertising another version or only JSON-RPC is incompatible with this entry.

## Submit and recover

```js
import { DatabaseSync } from "node:sqlite";
import { openA2A } from "agentkernel-scheduler/a2a";

const db = new DatabaseSync("remote.sqlite");
const client = openA2A(db, {
  scope: project.id,
  principal: currentAccount.id,
  endpoint: authorizedAgent.url,
  instance: authorizedAgent.instance,
  generation: authorizedAgent.generation,
  access: query => policy.authorize(currentAccount, query),
});
const capabilities = await client.discover();
const result = await client.send(
  { id: operation.id, kind: "send", text: operation.prompt },
  { stream: capabilities.streaming, onEvent: event => display.progress(event) },
);
```

The application supplies the project, caller, authorized agent registration and access policy. The synchronous policy receives the bound identity, endpoint, current action and any known operation or task ID. It returns `{ authorized: true }` with an optional HTTP `authorization` value for this request only. Deny by returning `{ authorized: false }`. Keep access credentials outside messages and logs. The host must validate the service's identity, generation and permitted origins. The client accepts HTTPS, or HTTP only on the IPv4 and IPv6 loopback literals. It refuses redirects, tenant-specific bindings and required extensions.

Each outbound operation checks the current Agent Card under `/.well-known/agent-card.json`. Streaming must be advertised by the exact registered interface. Network sends require the outermost database transaction to have committed. Supply a globally unique operation ID per user message. Repeating it with the same payload reads stored state. Changing the payload or bound endpoint fails. The database keeps request digests, task handles and results. Protect the file as application data.

- A `message` result is an immediate agent reply. A `task` result contains the remote task snapshot. Two tasks can share one `contextId`.
- Call `read(operationId)` for the local observation and `await refresh(operationId)` to check a nonterminal task by server-issued ID. Reopen with the same scope, principal, instance, generation and endpoint after restart.
- A lost reply returns `unknown`. If a task ID was received, refresh it. If no ID survived, preserve the original operation and reconcile it with the service before issuing any new work. A missing task after eviction, expiration or loss of visibility cannot establish nonexecution.
- `onEvent` receives validated SSE progress. The task handle is saved before the callback. The final task snapshot comes from GetTask. A partial artifact or a disconnected stream cannot settle the operation.
- `await cancel(operationId)` addresses only the registered task and requires the `cancel` permission. Only a terminal task state proves the outcome. Aborting a local fetch never sends a cancel request.

## Continue or revise

Send a new message ID and pass the earlier operation ID in `operation`. For `TASK_STATE_INPUT_REQUIRED`, use `kind: "input"`. For `TASK_STATE_AUTH_REQUIRED`, use `kind: "authorization"` only after the host has handled authorization through the agent's approved channel. The access policy must specifically authorize that action. Text alone cannot authorize a request.

For a revision of a terminal task use `{ kind: "rework", id, operation, artifactId, text }`. The adapter checks that the observed artifact belongs to that task. It sends the context ID, the prior task in `referenceTaskIds` and the artifact ID in a structured data part. The peer must understand the artifact reference. The old task remains terminal.

## Limits and evidence

This entry supports text requests, direct replies, ordinary task sends, streamed sends, task lookup and cancellation. It does not subscribe to an existing stream, load URLs supplied in artifacts, register callbacks or recover a lost task ID from unverified history. Responses are bounded at four MiB per HTTP request. Concurrent revisions use conditional local writes. Host-managed fencing is required before restoring an older SQLite backup.

The [isolated consumer tests](../../tests/protocols/a2a.test.mjs) launch an independent [HTTP list-processing agent](../../tests/protocols/a2a-agent.mjs) on loopback. The receiver computes results, records each start and implements interruption, user input, task eviction and cancellation. The external records let a reviewer check repeated sends across reopened connections. This covers the tested binding on one host. It does not certify interoperability with every vendor or a deployment's credential policy.
