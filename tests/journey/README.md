# G5 delivery checks

The Node 24 Actions consumer runs all `journey/*.test.mjs` files against the installed package. The checkout needs the history of [the design baseline](https://github.com/xxwtiancai/AgentKernel/tree/3efcb0dbcdc013af8b4b098a7b71d618d60f7fde). All candidate edits and Git publications happen in new temporary repositories without remotes.

The original control and three interrupted publications use the automated `ci-approver` role. A separate human-only flow stays pending. No automated actor sets the human flag.

## Human review request

[The unsigned request](resolution-request.json) identifies a one-use test operation. Its SHA-256 is `1095fa730d594d45d44e9a26c9c09750c0a4e3ea6349a1114b2a6d34692f1b9a`. The target has [the authorization rule](https://github.com/xxwtiancai/AgentKernel/blob/3efcb0dbcdc013af8b4b098a7b71d618d60f7fde/docs/roadmap/prd-agentkernel-v2.md#L213) and the selected candidate has [the integration requirement](https://github.com/xxwtiancai/AgentKernel/blob/3efcb0dbcdc013af8b4b098a7b71d618d60f7fde/docs/roadmap/agentkernel-v2-capabilities.md#L198). The conflict resolution keeps both rows, in candidate then target order, with one LF after each row. The final UTF-8 file is `review.md`, SHA-256 `14424e2663bf177e4ed6781176961d02b35c139aa7876e1641d9bf90524fd8e0`.

## Automated conflict control

A [different request](automated-request.json) covers M11.2 and M11.3. It operates only on `artifacts.md` under `refs/heads/policy-check` in a disposable Git repository. It cannot grant the operation described in the human request.

An independent process reviews the exact Git objects before and after the conflict. A separate automated policy process signs each decision using an ephemeral Ed25519 key. The test obtains the verification key on the policy process's IPC channel before submitting the request. It checks the signature over canonical JSON, rejects stale approvals and verifies one integration commit after reopening. The TAP record labels this source as automation.

## Human approval boundary

The human-only workflow requires a decision from the named reviewer on the exact operation, target and artifact version. Recheck that identity, the original input, the selected output, expiry and one-time use before applying a change. A different working tree or a new version requires fresh authorization. The CI policy key cannot authorize this operation. The pending request records no user approval.
