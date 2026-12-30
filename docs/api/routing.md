# Workflow transitions

Call `resolveTransition(states, currentStateId, ending, loopCounts)` from `agentkernel-scheduler/v2` when a step finishes. The result describes one decision. The caller owns the definition version, execution history, authorization, and durable commit.

```js
import { resolveTransition } from "agentkernel-scheduler/v2";

const states = {
  review: {
    id: "review",
    on: { reject: { next: "repair" }, "*": { terminal: "done" } },
    onError: { terminal: "failed" },
    onTimeout: { terminal: "cancelled", reason: "expired" },
  },
  repair: {
    id: "repair",
    on: { done: { next: "review" } },
    maxLoops: 2,
    onMaxLoopsExceeded: { terminal: "failed", reason: "limit" },
  },
};
const revision = resolveTransition(states, "review", { outcome: "reject" }, { repair: 1 });
// revision is { kind: "next", stateId: "repair" }
```

## Inputs

The state key must equal the step's `id`. Supply a validated definition. For a Paseo workflow, first use the matching host's public `validateWorkflowIR` function. Pass its `states` field directly. The integration that runs the step validates the reported outcome against the registered choices.

An ending contains exactly one of the fields below.

| Ending | Route |
| --- | --- |
| `{ outcome: name }` | The step's own `on[name]`, then its own `on["*"]` |
| `{ engineResult: "error" }` | `onError` |
| `{ engineResult: "timed_out" }` | `onTimeout` |
| `{ engineResult: "skipped" }` | `onSkipped` |
| `{ engineResult: "max_loops_exceeded" }` | `onMaxLoopsExceeded` |

An outcome called `error` selects a business route. Execution failure uses `engineResult`. A missing engine route never falls through to the business wildcard.

`loopCounts` records completed or started visits according to the engine's authoritative start record. Omitted entries count as zero. Before following a destination, the function compares that destination's visit count with its `maxLoops` value. At the limit it follows the destination's fallback instead. Replaying the same call leaves counts unchanged. Record the next visit only at its committed start.

## Result

- `{ kind: "next", stateId }` identifies a state to enter.
- `{ kind: "terminal", target }` carries the terminal status, optional reason, and any output expressions. The resolver does not evaluate expressions.
- `{ kind: "unhandled", reason }` reports a missing route, unknown state, or exhausted fallback cycle. The caller must stop normal progress and record the failure.

Malformed endings and targets throw `TypeError`. An invalid visit count or loop limit throws `RangeError`. The resolver checks the path it follows. Full graph validation belongs to the definition loader.

## Compatibility

The route projection follows [Paseo workflows 0.5.0](https://github.com/getpaseo/paseo/tree/45e16b0b7e6ab5f51d3eb2784b25d0cab395990c/packages/workflows). The package version matters even when an IR declares version 1. Version 0.6.0 changed the shape of trigger bindings. Select the matching host validator before passing step definitions. The optional host package stays outside AgentKernel's dependency tree.

The [source comparison](../../tests/origin/g5/README.md) records extraction details and verification boundaries. The [upstream license](../../tests/origin/g5/PASEO-LICENSE.txt) accompanies the installed resolver.
