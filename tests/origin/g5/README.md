# G5 workflow routing comparison

[The frozen comparison](../../../docs/roadmap/test-spec-agentkernel-v2.md#origin-check) applies the same validated workflow and endings to three choices. These letters describe source selection. Application cost uses a separate A0, A1, B comparison.

## Isolated reproduction

Run [run.sh](run.sh) on an Ubuntu GitHub Actions runner with Node 24, a clean home, and read-only checkout permissions. Provide a checkout of getpaseo/paseo at `45e16b0b7e6ab5f51d3eb2784b25d0cab395990c` in `HOST_SRC`, the candidate package path in `KERNEL_TGZ`, and a fresh artifact directory in `OUT`. The runner also provides `RUNNER_TEMP`.

1. Check the locked package and source digests. Reject corrupt judgments and altered fixture inputs before evaluating candidates.
2. Build the pinned host workspace with its own lockfile. Install AgentKernel offline in a separate consumer. Check that the installed archive contains the upstream license.
3. Use the public `validateWorkflowIR` export of the host build. Reject invalid trigger shapes, dangling targets, missing fallback routes, unbounded loops, and mixed terminal targets. Save the validated definition.
4. Compare the unmodified reference functions and the installed resolver against the independently declared results in [cases.mjs](cases.mjs). Run A, B, and C in fresh processes. Each path parks on two gates, repeats and contradicts the ending, then repeats the resume. The only start must follow the first valid resume.

| Route | Selection | Waiting and release |
| --- | --- | --- |
| A | Local routing supplement scoped to the validated fixture | The pinned [Orca gate extraction](../orca.mjs) |
| B | Installed `resolveTransition` | The same Orca extraction |
| C | The same installed resolver | Installed `createDomain` and `decide`, with ordinary v2 gates and a real start decision |

Both Orca paths keep a local task map and a dispatch marker. C records its gate receipts, revision, attempts, and permit in the public domain. The harness records per-process timing, memory use, and the full gate observations. The workload omits durable stores and user callbacks. Its elapsed times cannot establish host performance, production maintenance savings, or a complete workflow runtime.

## Source and redistribution

The resolver adapts [machine.ts lines 63 to 154](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows/src/internal/machine.ts#L63-L154) and [routes.ts lines 4 to 20](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows/src/internal/routes.ts#L4-L20) under the [Paseo Apache 2.0 license](../../../licenses/Paseo-Apache-2.0.txt). The source headers contain no separate third-party attribution. The resolver checks own keys, validates public input, copies terminal data, and follows fallback chains iteratively. The fixture extracts the reference bodies once from the pinned files after digest verification. Neither the installed code nor the host consumer imports a private package path.

The host exposes [definition validation](https://github.com/getpaseo/paseo/blob/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows/src/index.ts#L37-L43). It keeps workflow loading and validation. This test uses the pinned source build of version 0.5.0. A published package with the same version and later 0.6.0 trigger arrays require separate compatibility checks. On upgrade, recheck the [source inventory](../../../docs/architecture/coordination/evidence/source-reuse.tsv), licenses, public exports, validation controls, execution counters, and all three adapters.
