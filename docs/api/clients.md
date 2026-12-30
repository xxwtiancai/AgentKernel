# Client capabilities and local text sessions

Choose the entry that matches the receiver. A successful client exit alone cannot settle a task.

| Client | Input and final evidence | Recovery and cancellation |
| --- | --- | --- |
| [Function](v2.md) | An ordinary argument and a returned value, or a thrown exception | Cooperative abort through the execution signal. Only retry functions whose effects can be repeated. |
| [Existing session](v2.md) | The host binds the session, task, attempt and grant. It returns the actual result. | Reconcile the same grant if transport is lost. The host supplies stop evidence. |
| Codex 0.180.0 | The Paseo integration uses its app server and the host's authenticated approval channel | Reattach through the original host session. Recheck the active user and instance before an answer. |
| Claude Code 2.1.150 | The Paseo client pair uses the local model transport and a separate receiving session | The host retains the session and tool policy. The local text adapter below cannot resume it. |
| Pi 1.12.0 | JSON events, one prompt, a matching user message, assistant stop and settled session | One permit. Interrupt only. No tools or follow-up. |
| OpenCode 2.7.0 | JSON step events for one session and message, text and normal step finish | One permit. Interrupt only. No tools or follow-up. |
| Gemini CLI 0.74.1 | Streamed JSON messages from a local GenerateContent endpoint, final success and token counts | One permit. Interrupt only. No tools or follow-up. |
| [Process](process.md) | JSON frames with the complete grant binding and observed exit | Keep the permit until the process is known to have exited. |
| [Linux terminal](process.md) | Same frames in a fresh pseudo-terminal. Echo is never a result. | The launcher exit cannot confirm the worker's stop. |

## Configure an installed CLI

Use Linux and Node 24. The host installs and verifies the binary and provides an isolated, private scratch directory. The SDK checks the actual version string before sending a prompt. Supply the exact model served on your authorized loopback endpoint. For Pi and OpenCode, use an OpenAI-compatible Chat Completions URL ending in `/v1`. For Gemini CLI, give the base URL without a trailing slash and serve the local model alias on the v1beta GenerateContent route. No model server is started by the SDK.

```js
import { clientProfile, createCliSession } from "agentkernel-scheduler/clients";
import { createTeam, session } from "agentkernel-scheduler/v2";

const profile = clientProfile("pi");
const client = createCliSession({
  id: "editor", client: profile.client,
  binary: "/opt/agents/bin/pi", root: "/var/tmp/private-agent-work",
  endpoint: "http://127.0.0.1:11434/v1",
  model: "qwen3:4b-instruct-2507-q4_K_M",
  instruction: "Explain the validation error in one short sentence.",
});
const team = createTeam({ agents: { editor: session(client) } });
const job = await team.delegate({
  to: "editor", key: "explain-42", input: "Row 42 is missing an order number."
});
try {
  const reply = await job.result();
  console.log(reply.text);
} finally {
  await client.close();
  team.close();
}
```

The CLI processes receive a fresh home and an empty working directory for each independent invocation. Only that newly created project is trusted by Gemini. The SDK removes its own scratch subtree afterwards. The prompt travels as an argument, so use non-sensitive text in a private process namespace. Reject leading whitespace, command prefixes, file references containing `@`, malformed Unicode and inputs over 16,384 UTF-16 units. The host provides network isolation, a trusted binary and model metering. The adapter does not supply a sandbox or use personal credentials.

## Results and limits

`clientProfile(name)` reports the tested wire format, version, input, result strength, turn limit and interrupt behavior. Tools, model changes, appended history and resuming an old conversation are unavailable in these profiles. Create a new session only for a new authorized task. The binary reports the session ID. Gemini's identifier is represented by its digest. Preserve grant evidence outside the process for crash recovery.

Reusing the same binding and input on the same handle shares the initial promise. A changed input under the same grant conflicts. A second permit or unsupported input is refused before execution. These refusals carry code `failed` and a reason. A missing final reply, unrecognized content, interruption or lost status after launch leaves the result uncertain. The default timeout is 60 seconds, with a maximum of 20 minutes. Closing interrupts the local process group. It cannot confirm that a remote effect or an escaped descendant stopped.

`readCliResult(format, events, prompt)` parses the client transcript only. The host must still verify the process exit, operation binding and any external effect. The optional observer records lifecycle events and identifiers. Keep them in private host storage. `cliFailure` maps unsuccessful output to a category. `openCodeConfig` produces the restricted local provider configuration.

The [Pi event contract](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/types.ts#L812-L828) contains additional event types outside this text profile. The [hosted examples](https://github.com/xxwtiancai/AgentKernel/tree/codex/v2-recovery/integrations/clients) verify independent request and response counts against the local model. These runs provide no evidence of access to vendor accounts or paid services.
