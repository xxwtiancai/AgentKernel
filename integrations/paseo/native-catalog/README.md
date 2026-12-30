# Paseo native tool catalogs

The [U01 workflow](../../../.github/workflows/paseo-catalog.yml) checks
the [frozen Paseo names](../../../docs/architecture/coordination/coverage/paseo-tools.tsv)
against actual MCP `tools/list` responses. It uses a new isolated host at
[45e16b0b](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c)
without AgentKernel or a daemon patch. No existing account, device or workspace
is queried. The runner disables plugins and blocks network access outside its
own loopback interface. Codex 0.180.0 receives no task. A denial listener
rejects provider requests and the judge requires zero model requests.

## Identity and expected names

Paseo authenticates each [internal MCP request](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/auth.ts#L304-L349).
A device creates a Codex session through the authenticated WebSocket
client. The [observer](observe.mjs) lists the tools with the session's
own capability token. The restricted creator has only `workspace.read`
and `workspace.write`. A separate read of daemon configuration must fail
for that device. The owner reads the same configuration successfully.

| Observation | MCP caller | Expected catalog condition |
| --- | --- | --- |
| `ownerIpc` | Owner socket | Both scopes, 40 names |
| `ownerAgent` | Owner-created agent | Interactive groups without voice or browser, 47 names |
| `restrictedAgent` | Restricted device's agent | Same groups and provider policy |
| `preexistingAgent` | Same agent after a provider policy change | Original launch policy |
| `disabledAgent` | New agent on the restricted device | Provider disables `send_terminal_keys` |
| `schedulesOff` | Same new agent | Live daemon policy also disables the schedules group |

The [judge](judge.mjs) checks every returned name, handles absent names
separately from incomplete pagination and reports differences in the
input schema hashes. Each digest uses the JSON input schema with object
keys sorted at every depth. Array order is preserved. Unknown tool names
are hashed. No tool arguments, schema text, credentials or account IDs
are exported.

The [ec57663 run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52812945778)
returned one complete page per observation. The counts in table order
were 40, 47, 47, 47, 46 and 35. Both devices' initial agent catalogs
had the same names and input schema hashes. The restricted device's
configuration read returned `access_denied`. The judge rejected all
18 corrupted observations before the host started.

## Limits

The fixture creates disposable accounts and writes settings in a temporary
home. The only MCP discovery request is `tools/list`. No tool is invoked.
Paseo can refresh plugin discovery during internal enumeration. The fixture
has plugins disabled. External MCP credentials can record use and are
outside this experiment. These observations concern a new runner instance.
They cannot establish another deployment's catalog, plugin or mobile
capabilities, peer access, approval behavior, or effective permissions
at execution. U01 remains open.
