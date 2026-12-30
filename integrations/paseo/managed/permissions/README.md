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

## Evidence limits

The [test](exercise.mjs) supplies synthetic account facts and records in
the real host storage. It invokes the original permission tool for the
self, unrelated agent and same-name parent on a different server. It tests
native tool disabling, read-only access, MCP matching and inheritance of
unmatched denial. The independent [judge](judge.mjs) checks the decision
outcomes and readback through another SQLite connection. A positive gate
answer only records the AgentKernel decision. It cannot stand in for a
provider accepting an answer. No client, model or credential is involved.

This covers a P.X07 and HP16 policy slice. Real session authentication,
provider-raised permissions, direct CLI delivery, plugin cancellation,
archive and the other HP16 paths still need separate evidence.
