# T3 Code native tool visibility

The [Actions workflow](../../../.github/workflows/t3-native-catalog.yml) compares T3 Code's original MCP registrations with the [105-name U01 matrix](../../../docs/architecture/coordination/coverage/t3code/tools.tsv). It checks HT01, HT02, HT07, HT09, HT10, HT17 and the relevant discovery conditions in T.X08 and T.X12. AgentKernel does not participate in the request.

## What the job observes

The job checks out [d162d2b4](https://github.com/pingdotgg/t3code/tree/d162d2b47b5fcc405cb5aea78ade8af5dca27faf). It installs T3's pinned dependencies with the frozen lockfile. An isolated test uses the original [offline fixture](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/provider/AgentContextBudget.test.ts#L113-L316) with temporary storage, an empty provider registry and no devices. The job creates a separate test file beside the original in a temporary copy. It leaves the native sources unchanged.

The test registers [layerTools](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/mcp/McpHttpServer.ts#L1881-L1899) and [layerToolSearch](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/apps/server/src/mcp/McpHttpServer.ts#L2104-L2134) with the Effect MCP router. Each request passes a supplied caller profile directly to the in-process handler. The only method is `tools/list` on the sessionless 2026-07-28 protocol. No listener starts. Each run uses a private network namespace, an unprivileged account and an empty home.

- `full.json` contains the seven frozen columns and the effects of changing access, background wait, link visibility, forge availability, grouping and feedback. The linked profile describes an already admitted caller. The run enables the home widget registrations.
- `defaults.json` records the four regular callers with widgets and groups disabled. It also checks the same profiles with feedback off.
- Both files include [display-name resolution](https://github.com/pingdotgg/t3code/blob/d162d2b47b5fcc405cb5aea78ade8af5dca27faf/packages/shared/src/t3McpToolPresentation.ts#L493-L560). A display label grants no rights. The separate HTTP registration `tool_call` has no display alias. The verdict lists additional display labels outside the observed catalog.
- `controls.json` records which comparison checks rejected damaged observations before the host ran. `verdict.json` summarizes the exact name comparisons. The artifact includes input digests, timings and checksums.

## Evidence boundary

This is an original host catalog check with constructed invocation profiles. It cannot establish effective account rights, device availability, pairing, dynamic discovery after search, third-party tools or execution. It never requests a credential, opens a user session, performs a search, invokes a tool or contacts a model. U01 remains open for those cases.
