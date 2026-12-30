# Paseo permission scope

The [G2a check](../../../../.github/workflows/paseo-permissions.yml) runs
the original [Paseo caller policy](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/agent-caller-policy.ts#L207-L237)
and [permission tools](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/tools/paseo-tools.ts#L4231-L4302)
on an isolated Linux runner. Paseo stays in its own workspace with its
[license](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/LICENSE).
The SDK receives no new dependency.

## Apply the boundary

[scope.mjs](scope.mjs) belongs beside the pinned server's source tree, as
installed by [run.sh](run.sh). Bind its host argument from the authenticated
daemon call. Supply the active catalog, live SessionAuthorization, caller,
AgentManager, AgentStorage, provider snapshot manager, server ID, scope,
build, policy, authority generation and domain facts. Fetch the pending item
and its gate from trusted storage. Keep its ID, target, workspace, creation
time, version and assigned principal immutable. Revalidate the generation
and catalog when a caller or policy changes.

- Use `principal` for the gate recipient. The account acting directly and
  the same account acting through an agent have different keys.
- `visible` selects readable requests. A caller can see a descendant's
  human-only request without permission to approve it.
- `approval` maps the exact request and proposed decision for an independent
  authority to review. The application supplies its approved evidence to
  `answer`. Never accept the granted flag or caller identity from tool input.
  Use the canonical item as the gate ID. The authorized application owns
  this gate. It must serialize changes to the item and its authority
  with the final decision.

## Read the two permission trials

The [test](exercise.mjs) supplies synthetic account facts and records in
the real host storage. It invokes the original permission tool for the
self, unrelated agent and same-name parent on a different server. It tests
native tool disabling, read-only access, MCP matching and inheritance of
unmatched denial. The independent [judge](judge.mjs) checks the decision
outcomes and readback through another SQLite connection. A positive gate
answer only records the AgentKernel decision. It cannot stand in for a
provider accepting an answer. This trial uses no client or credential.

The [device trial](devices.mjs) starts the pinned Paseo daemon twice.
It runs the original source first. The second copy uses the
[host patch](session.patch) and the [named reviewer check](named.mjs).
Each comparison uses a new directory, an invited device, three idle Codex
sessions and an agent MCP credential. Only the loopback interface is
available. The [judge](device-judge.mjs) checks the following observations.

- The parent can list the child's request. It cannot answer for itself
  or an unrelated agent. Its tool list includes terminal input.
- The invited device loses write access. Its response must fail and the
  request must stay pending. After access returns, the device declines
  the proposal. Both the manager and the adapter must remove that request.
- The parent tries to decline a second proposal assigned to the device.
  The original daemon knows the parent is an ancestor. The managed
  daemon must also require the assigned account's authenticated session
  and the application's authorization for this exact response.
- Closing the parent invalidates its MCP credential. The unrelated
  request stays pending.

The managed run also checks two paths outside that comparison. A daemon
owner who lacks the named assignment must leave the request pending.
Paseo's [automatic permission handler](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/agent-manager.ts#L9411-L9424)
calls the provider directly. The patch keeps a matching automatic grant
pending for named review and leaves automatic refusals in force. Two
extra sessions check those policies. The total process times and memory
figures include these checks and cannot establish a performance change.

The trial calls Paseo's
[plan approval method](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/providers/codex-app-server-agent.ts#L4753-L4792)
directly to exercise a deterministic pending request. Both trials retain
the original client session before the provider registry wraps it. The
[first run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52807399770)
found that the wrapper hides this method. No model supplies
a plan. The authenticated device runs under automation. Its response
does not prove that a person reviewed the plan.

The application registers its target before issuing the plans and owns
the reviewer assignments. Each assignment permits one exact response.
The gate records the decision before delivery. If delivery fails, check
the provider before retrying. The in-memory assignments cannot recover
across a restart. CLI delivery, plugin cancellation,
and archive still need separate checks.
