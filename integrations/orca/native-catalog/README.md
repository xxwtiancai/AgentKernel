# U01 Orca command and caller catalogue

The [Actions job](../../../.github/workflows/orca-native-catalog.yml) reads the
[Orca source at 8a238481](https://github.com/stablyai/orca/tree/8a238481be32889e88b0c8c1abe4bb4049069fea).
It checks [P02 and O.X08 through O.X10](../../../docs/architecture/coordination/coverage/orca.md#u01-复核--本机公开目录和固定主版)
against the G0 tables at `3efcb0d`. The only packages in the temporary build
are the two tools already used by the Orca claim job. The job checks them
against the upstream lockfile before bundling.

## Reading the artifact

- `controls.json` records the damaged projections the judge rejected before
  the native run. One case swaps two member decisions while keeping their count.
- `observed.json` contains the actual output from Orca's discovery and method
  functions. The observer calls `buildAgentContext` on the orchestration specs
  after the same `withFullRecordFlag` mapping as the CLI. It preserves the
  order of flags and lists hidden commands separately.
- Each `rpc` key omits the `orchestration.` prefix. For each key,
  `denyRpcMethodForCaller` evaluates four input scopes. A true result for
  `phone`, `teammate`, `member`, or `paused` means this method-name check
  returned no refusal. The team inputs all have workspace access.
  `route`, `reach`, `view`, and `retired` preserve separate native decisions.
  For example, the teammate name check can admit `run` while the contract
  still marks it retired.
- `capabilities` contains the host protocol's orchestration declarations.
  `mutations` records the native classification of check and dispatch variants.
  The observer never sends these requests.
- `verdict.json` summarizes a successful exact comparison with the frozen
  [CLI projection](../../../docs/architecture/coordination/coverage/orca-cli.tsv)
  and method tables. The judge independently checks the keys in the generated
  parameter catalogue. `environment.txt`, `build.json`, `observe.time`, and
  `SHA256SUMS` identify the inputs, build graph, cost, and observations.

## Evidence boundary

The unprivileged process has an isolated network namespace and permission
to read only the bundle. It uses no AgentKernel package, credentials,
running Orca instance, or authenticated connection. The four scope inputs
are fixed test data. This experiment covers native method classification
and CLI discovery. Actual user roles, pairing, device negotiation, object
access, final approval, plugin visibility, and downstream effects remain
open. The results cannot close U01 or establish host takeover.
