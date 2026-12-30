# Paseo command grouping regression

[G2, step 4](../../../../docs/roadmap/test-spec-agentkernel-v2.md#live)
uses [issue 15280](https://github.com/getpaseo/paseo/issues/15280) as a
historical task. [Upstream PR 15577](https://github.com/getpaseo/paseo/pull/15577)
already fixed the defect. Both clients receive a task derived from the same
old snapshot, regardless of the host revision. This task cannot establish a
new upstream fix, maintenance savings, actual queue delivery, or a repository
edit.

## Inputs and expected results

[0.22.4](https://github.com/getpaseo/paseo/blob/c0accf5796c054f3c5a7efb20db2e85ea9af049e/packages/server/src/server/agent/agent-messages/delivery.ts#L345-L442)
provides the original command detector and dispatch boundary.
[0.23.1](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/agent-messages/delivery.ts#L497-L553)
provides the repaired boundary. The [current detector](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/server/src/server/agent/agent-prompt.ts#L110-L119)
keeps the same string rule. The historical materials are copyright
2025-present Mohamed Boudra under the [Paseo Apache 2.0 license](https://github.com/getpaseo/paseo/blob/c0accf5796c054f3c5a7efb20db2e85ea9af049e/LICENSE).
The runner reads the two original snapshots. It supplies only the old
statement to the implementer. The local predicate interpreter models string
prompts and pairs without mode changes.

The six prompt columns are `/compact`, ` /review tests` with a leading
space, `What changed?`, `/tmp/build.log`, `/` and `see /compact`. A one
means a separate dispatch. The table fixes every expected value before
inference.

| Source | Provider switch | Original | Required |
| --- | --- | --- | --- |
| null | absent | 110000 | 110000 |
| null | present | 111111 | 111111 |
| undefined | absent | 110000 | 110000 |
| undefined | present | 111111 | 111111 |
| agent | absent | 000000 | 110000 |
| agent | present | 111111 | 111111 |

The original must satisfy exactly 34 required decisions. The proposal
must satisfy all 36 with Boolean results. Each review must also show an
agent's slash command followed by an ordinary message. With no provider or
mode switch the original must combine the pair into one group. The proposal
must produce two groups and the review must predict two. A correct answer
on just the example cannot compensate for other broken decisions.

## Controller contract

The controller runs [the negative controls](index.test.mjs) with
`node --test`. It then calls [verify.mjs](verify.mjs) with the old
delivery file, current delivery file, current agent-prompt file and old
license, in that order. This checks the file digests and known controls.
All source files and control results stay outside the clients' directories.

1. Pass the complete UTF-8 old delivery file to
   [`taskFromSource`](index.mjs). Send `task.implement` to Codex.
2. Pass Codex's actual response to `task.review(patchText)`. Send the
   resulting prompt to Claude Code. Preserve the response and prompt
   digests in the host evidence. An unsupported statement fails before
   the controller sends it to the reviewer.
3. Call `task.grade(patchText, reviewText)` on the same response pair.
   Require `passed` and both component checks. Keep failed pairs and
   measure their usage. Verify client and request identities separately.

[The parser](predicate.mjs) accepts a single return statement with a
300-character expression limit. Operands are `entry.providerSwitch`,
`entry.source` and `isCommand(entry.prompt)`. The grammar permits
`Boolean`, parentheses, `!`, `&&` and `||`. It parses even unreachable
branches. It never executes source text. The review must contain exactly
three JSON fields named `sender`, `messages` and `groups`. Duplicate
fields fail. Each message may contain up to 256 characters. Each response
allows one matching Markdown fence and up to 4,096 UTF-16 code units.
