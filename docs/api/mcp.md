# MCP tools, resources and durable tasks

`connectMcp` connects an existing child process to an application-owned SQLite connection. The client uses [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio). The host starts the server, limits its environment, verifies the server identity and owns process shutdown. Use a separate stdout stream for each connection.

## Version and permissions

The client probes `server/discover` and checks for [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/lifecycle). Each modern request carries its protocol version, client identity and capabilities. For servers that return JSON-RPC method-not-found during that probe, the client can negotiate [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) through `initialize`. Set `allowLegacy: false` to reject that fallback. The legacy profile supports direct tool calls and resource reads.

For modern peers, both sides must advertise the [Tasks extension](https://modelcontextprotocol.io/extensions/tasks/overview). This adapter uses the [released 2026-07-28 schema](https://github.com/modelcontextprotocol/ext-tasks/blob/main/schema/2026-07-28/schema.ts), SHA-256 `35a4ae593e60410716196773b5b63e8cb4677ddb49edc1afb8bbb43753dda4e7`. A tool call can complete directly even when both sides support tasks. Unknown result variants fail closed.

Pass a trusted `identity` with a stable scope, principal, server and generation. The application checks the live permission and connection binding in `authorize(identity, method, target)`. The target is the server name for discovery, the tool name for invocation and the resource URI for reads. Task operations check the local operation ID and the remote task ID. Only an explicit `true` authorizes the action. A change of principal, server or generation cannot claim an existing operation.

```js
import { connectMcp } from "agentkernel-scheduler/mcp";

const client = await connectMcp(db, child, { identity, authorize });
const request = {
  operation: "bill-8", context: "travel", message: "check-total-8",
  tool: "sum", arguments: { amounts: [19, 23, 7] },
};
const receipt = await client.call(request);
const resource = await client.readResource("ledger://travel/total");
```

The application supplies `db`, `child`, `identity` and `authorize`. The tool name and URI in this example refer to the [expense server](../../tests/protocols/mcp-server.mjs) used in isolated verification.

## Results and control

Both [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/schema#contentblock) and [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/schema#contentblock) define five tool content types. The adapter accepts text, images, audio, resource links, and embedded resources. It checks the required fields and decodes base64 data for validation. It neither fetches links nor interprets media. This profile accepts object-valued `structuredContent`.

An unknown content type or malformed block rejects the whole reply with `code: "protocol"`. An identical direct call then returns `kind: "unknown"` with the original request ID. For a rejected task result, poll the existing task again. The same rules apply when an older database contains an unsupported result. Neither recovery path sends another `tools/call`.

- `capabilities()` returns the negotiated version and flags. Refresh a modern connection with `discover()` before using a changed configuration. Refresh invalidates the old snapshot first. On disconnect, reconnect with the original application identity and database.
- `call(request)` persists the operation and initial JSON-RPC ID before sending. An identical replay reads the stored receipt. A changed payload under the same scoped operation ID fails. Store the database under the same access controls as tool inputs and outputs.
- A receipt identifies the original context, message, operation, protocol and JSON-RPC request. `kind: "result"` and `kind: "tool_error"` are direct responses. `kind: "unknown"` means the tool call has no usable receipt. Reconcile those effects at the application before attempting any new operation.
- For `kind: "task"`, call `get(operation)` after the server's suggested polling interval. Polling too early raises `poll_interval`. The client preserves the remote ID across disconnects. A creation receipt has `detailed: false`. Even a terminal creation status needs a poll for the detailed result.
- When a detailed task needs input, present its outstanding form requests to the authorized user. Call `answer(operation, taskId, key, reply)` separately for each approved response. A duplicate key cannot change a stored answer. After losing the update acknowledgment, poll again and retry the identical answer only if the key is still outstanding. The application must validate user input against the requested schema.
- A successful `cancel(operation, taskId)` records the acknowledgment. Check `get(operation)` for the actual outcome. The server can still report completion.
- A detailed completed task contains `task.result`. Inspect `isError` for business failure. A failed task contains `task.error`. A cancelled task has its own terminal status. After the advertised TTL elapses, an invalid task ID response on retrieval yields `kind: "expired"`. Without that evidence, a disconnect does not imply expiry or cancellation.
- `close()` stops accepting responses. The host closes its own pipes and database. Do not dispatch a request inside an open database transaction.

## Verification scope

[Protocol tests](../../tests/protocols/mcp.test.mjs) exercise two wire versions and the released Tasks profile through a separately spawned SQLite expense service. The service sums amounts, persists bills and records charges. The tests reopen both sides after lost replies, inspect actual charges and retain sanitized request and response frames in the test output. Tests use synthetic expense data and run on isolated GitHub Actions workers.

The adapter supports polling, form elicitation within tasks and newline-delimited JSON-RPC. HTTP transports, notification subscriptions, inline multi-round requests, legacy task drafts and arbitrary server-to-client requests remain outside this profile. Use an application-controlled server and an independently fenced database for restoration across writers.
