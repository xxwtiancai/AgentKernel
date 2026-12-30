# Claude Code with local Qwen3 4B Instruct 2507

This G2 compatibility check covers one text request on an isolated
Paseo worker. The [pinned daemon](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/providers/claude/agent.ts#L4484-L4507)
owns process creation and the SDK query. Its [launch code](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/providers/claude/query.ts#L105-L155)
runs the Claude Code executable from the pinned 2.1.150 client install.
The [server manifest](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/package.json#L139)
selects Claude Agent SDK 0.3.354. The host code uses Apache-2.0. The
client and SDK remain external test components under their original
licenses. Neither binary ships with AgentKernel.

## Isolation

[attach.mjs](attach.mjs) checks the original provider and launcher hashes
in an Actions temporary directory. The patch selects the dedicated
`AK_CLAUDE_AGENT` only. It refuses resumed sessions, command overrides,
injected provider credentials, and alternate query factories. It uses
[Ollama's local Anthropic API settings](https://docs.ollama.com/integrations/claude-code)
with a loopback meter on port 11436 and a dummy local token. The worker
must run without credentials in a network namespace with loopback only.

The [SDK options](https://code.claude.com/docs/en/agent-sdk/typescript)
disable built-in tools, filesystem settings, and additional MCP servers.
The launch check requires an empty tool list and strict MCP configuration.
The client initialization event must confirm the client version, exact
model name, zero tools, and zero MCP servers. The
[client environment](https://code.claude.com/docs/en/env-vars) limits
output to 2,048 tokens and disables background traffic. The HTTP meter
must separately verify streaming, model identity, and tool restrictions.

## Evidence

The host reports only identifiers, hashes, counters, and enumerated
errors over the trusted worker connection. The controller keeps raw IDs
in memory and hashes them before archiving a receipt. It must reject
unmatched, repeated, or missing frames. The [receipt check](receipt.mjs)
matches the queue key and SDK prompt to the provider process, session,
turn, and output. Compare the returned assistant message ID against the
independently observed HTTP message ID. The [negative controls](receipt.test.mjs)
exercise incorrect identity, missing events, tool exposure, and tampered
input and output. They cannot prove that a model ran.

The [host's run tracker](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/providers/claude/main-session-runs.ts#L40-L52)
cannot use command lifecycle events with Claude Code 2.1.150. This check
requires a single pending input and independent endpoint evidence. It
cannot establish attribution for concurrent requests, tool use, or the
two-client repository task. Discard the temporary host copy to remove
the instrumentation.
