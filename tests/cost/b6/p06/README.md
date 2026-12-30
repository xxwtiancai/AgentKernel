# B6 P06 original-ID redelivery

The [hosted job](../../../../.github/workflows/p06-origin.yml) measures [OpenChamber P06.R](../../../../docs/roadmap/agentkernel-v2-projects.md#p06) against the [B6 requirement](../../../../docs/architecture/coordination/evidence/comparisons.md). The [MIT source](https://github.com/openchamber/openchamber/blob/77238646834926a445f21f1bb31efbb440215194/LICENSE) is v2.12.1 at commit `77238646834926a445f21f1bb31efbb440215194`. The [upstream regression](https://github.com/openchamber/openchamber/blob/77238646834926a445f21f1bb31efbb440215194/packages/web/server/lib/pools/messaging.test.js#L147-L175) describes the same delivery-ID invariant.

## Native boundary

The observer calls the original queue, pool SQLite store and worker access code. It supplies two admitted test sessions under fresh claims, drives `squad.message` and reads `squad.messages`. The production [delivery loop](https://github.com/openchamber/openchamber/blob/77238646834926a445f21f1bb31efbb440215194/packages/web/server/lib/pools/worker-access.ts) generates the actual delivery IDs, retries and clears pending state. A clean temporary build uses the upstream lockfile versions and integrity hashes for zod, ws and esbuild. The source itself receives no changes. The runtime runs without network interfaces beyond a private namespace. Separate child processes receive read access to the prepared app and write access only to their own temporary directory.

The delivery port sends the real notices to an independent process with a durable SQLite ledger. That receiver accepts a delivery ID once, checks repeated bytes as parsed invoice items, and computes the total from committed rows. No model or external service is invoked. The receiver supplies deduplication. This experiment cannot establish duplicate suppression by a receiver without that guarantee, support for remote machines, or the behavior of a production OpenCode installation.

## Fixed observations

Five normal runs, three interrupted runs and three first-attempt refusals use the order in [judge.mjs](judge.mjs). The original host receives an expired claim followed by one repeated request and one different request. The expired claim must produce no message. Expect two logical messages, two different wire IDs, two accepted items and a total of 75 cents. Query one message per page and check both pages after a separate fresh process opens the store.

- In each interruption, the supervisor checks the receiver's first committed item and kills the sender before replying. The next process must reopen two pending messages, deliver the first with its original ID, then deliver the second.
- On each refusal, the receiver records the attempt without an effect. The original retry timer runs on the real clock. The next attempt must reuse the same ID.
- The sender has 25 seconds per invocation. Each case allows three delivery attempts and 60 seconds total. The suite has a 240-second outer timeout. No truncation or missing observation counts as success.

The job runs [F18 controls](controls.test.mjs) before the native trial. Compare `controls.tap`, `environment.txt`, `loaded.sha256`, `upstream.patch`, `cost.tsv`, each numbered JSON trace and `verdict.json`. Only a complete pass permits A1 to reuse A0 for this specific receiver contract. A0 then needs zero additional upstream production lines, so a percentage reduction is undefined. Binding, receiver, verification and setup costs remain separate. Timings include process launches, database work and deliberate recovery delays. They provide no throughput or latency claim.
