# ACP v1 child sessions

Import `connectAcp` from `agentkernel-scheduler/acp`. Give it the standard streams of an agent process that the host started and authorized. The host owns authentication, process termination, the working directory, and any access to files. The adapter accepts newline-delimited UTF-8 JSON-RPC 2.0 frames and negotiates ACP major version 1.

```js
import { connectAcp } from "agentkernel-scheduler/acp";

const client = await connectAcp(agentProcess, {
  onUpdate(event) {
    transcript.append(event.sessionId, event.update, event.historical);
  },
  onPermission(request, signal) {
    return device.resolve(request, signal);
  },
});
const parent = await client.newSession(approvedDirectory);
const turn = await client.prompt(parent, "Review the selected revision");
const descendants = client.sessions().filter(entry => entry.parent !== null);
```

Use `onUpdate` to record the outer session of each update. A session message can name its own sender and recipient. The client routes it to the transcript indicated by the outer session. An agent can send updates and ask for permission after a parent prompt returns. Keep the connection open for that work.

## Authority

The host supplies pre-existing parent IDs through the `roots` option only after verifying the same agent and account. Never derive that list from a child announcement, message text, or display link. The client registers new parents only from the result of `newSession`. The session tree permits a single parent for each child.

The default client advertises `subagents`. Use `subagents: false` to omit this capability. Cancel is the only supported client-initiated child operation. A child grants that operation with an object in `capabilities.cancel`. A new capabilities object replaces all previous child permissions. Omitting the field preserves the current ones. Passing an empty object or null removes the grant.

A permission callback receives the request ID, session ID, tool call and choices. It must return a matching option ID or null. Missing callbacks, errors, and unrecognized choices cancel the request. The callback receives an abort signal when the request is withdrawn. Do not apply its decision to another request, even if both requests have the same tool call ID.

## Cancellation and recovery

`client.cancel(sessionId)` sends a notification. It does not assert that the work stopped. Check each descendant independently. A child's cancelled stop reason clears its own pending permission requests. A running sibling can still need a decision. Use `closeSession(parent)` when the peer supports it and you need to release the entire group.

`sessions()` returns the parent relationship, attachment status, current cancellation grant, and reported state. An active attachment can be idle. A terminal business result needs its own evidence. A disconnected session has no current state and no cancellation grant. Await `client.closed` to observe a transport error, or call `disconnect()` to end the local stream.

To recover a known parent, connect to the replacement process with `{ roots: [parent] }`. Use `load(parent, cwd)` for history or `resume(parent, cwd)` for live attachment. Each requires an explicit agent capability. The load response separates replayed states from live observations. The client discards earlier cancellation grants and all provisional state if attachment fails. It never submits the old prompt on reconnect.

## Protocol and evidence

The contract follows [ACP v1 initialization](https://agentclientprotocol.com/protocol/v1/initialization), [stdio](https://agentclientprotocol.com/protocol/v1/transports), [subagents](https://agentclientprotocol.com/protocol/v1/subagents), [permissions](https://agentclientprotocol.com/protocol/v1/tool-calls), and [session setup](https://agentclientprotocol.com/protocol/v1/session-setup). The client handles text prompts and permission requests. It does not advertise filesystem, terminal, or elicitation support.

The [isolated consumer](../../tests/protocols/acp.test.mjs) launches a [separate ACP process](../../tests/protocols/acp-agent.mjs). It computes a sum and a maximum, writes only permitted results, and records wire frames in both directions. The tests also cover process death, history replay, rejected child methods, permission cancellation, and an independent surviving child. These synthetic numeric workloads test the protocol. Third-party clients and model inference require separate verification.
