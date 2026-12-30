# Replaying scheduling decisions

`ak replay` is a deterministic simulator. It accepts a JSON file or standard
input, prints JSON, and exits. It never executes a workload, contacts Ripsaw,
reads host load, or changes the policy used by `ak run`. Each invocation starts
with empty accounts. Use opaque labels because the report includes them.

With `ak` on PATH, try the [mixed trace](../examples/replay/mixed.json) from the checkout or extracted archive.

```sh
ak replay examples/replay/mixed.json
```

The first launch commits 6 CPU units and 8 GiB from a 10 CPU, 24 GiB
budget. Only 4 CPU units remain. Request `b` can run with three workers,
still reserving 12 GiB. Request `c` needs 4 CPU units and 10 GiB. While it
waits, `d` can pass once. Finishing `d` alone leaves too little room for
`c`. Finishing `a` then admits `c`. The resulting order is **a, b, d, c**
and the remaining budget is **3 CPU units and 2 GiB**.

## Compare one policy change

The optional `jq` commands below compare the same arrival and completion
events in the [fanout trace](../examples/replay/fanout.json). Ten requests
share one root in the same project as a small check.

```sh
ak replay examples/replay/fanout.json | jq '[.starts[].id]'
jq '.policy.root_fairness = false' examples/replay/fanout.json |
  ak replay - | jq '[.starts[].id]'
```

| Scenario | Expected result |
| --- | --- |
| Fanout with root accounting | `build-01`, `build-02`, `check`, `build-03` |
| Fanout with project accounting only | `build-01`, `build-02`, `build-03`, `build-04` |
| [Two requests ready together](../examples/replay/lookahead.json) | Four build jobs and four test workers fit together. Turning off lookahead admits only the eight-job build. |
| [Low load](../examples/replay/low-pressure.json) | After two samples at 0.1 CPU, the waiting compile can start alongside the first task. |

These are counterfactual decisions on synthetic inputs. They do not measure
latency, CPU enforcement, or the performance of any live scheduler. A changed
policy can invalidate subsequent events. A `finish` for a request still in the
queue is rejected, so compare a common prefix or resupply the measurements
and completions appropriate to each run.

## Trace format

A trace contains `capacity`, an optional `policy`, and an ordered `events`
array. Each event except `observe` runs the selection loop until no further
start fits. All options and resource names for a chosen request are committed
together before the next selection. A request waiting for a lock holds
nothing. There is no lookahead into future events.

| Event | Additional fields | Meaning |
| --- | --- | --- |
| `submit` | Request fields | Make one request ready and dispatch immediately. |
| `batch` | `requests` | Make a nonempty array of request objects ready before dispatch. The nested objects omit `event`. |
| `sample` | `seconds`, optional `usage`, `headroom`, `critical` | Advance the service clock and update measured demand. |
| `cancel` | `id` | Remove a waiting request. Keep a running request and its claims in `cancelling` until confirmation. |
| `finish` | `id` | Confirm termination and release all claims once. Repeated terminal events are harmless. |
| `observe` | None | Record a read-only snapshot. This cannot consume bypasses or advance service time. |

Every request needs a unique `id` and 1–16 `options` in descending preference
order. Each option explicitly declares `cpu` (positive logical CPU units) and
`mem_gib` (nonnegative peak GiB). It may also declare one positive integer
knob, `jobs` or `workers`. The knob must stay consistent, and resource claims
and knob values may only decrease or stay constant as the list progresses.
Provide exactly one option for a fixed user setting. The caller supplies
every estimate. The simulator never scales memory from a worker count.

Optional request fields are `project`, `root`, `tool`, `interactive`, and
`exclusive` (up to 16 distinct resource names). Roots are scoped to projects.
Missing roots share one anonymous group within each project. Missing projects
share a default project. Tool names are descriptive. Only declare options
your actual tool and project will accept.

### Measurements

```json
{
  "event": "sample",
  "seconds": 0.25,
  "usage": {"a": {"cpu": 1, "mem_gib": 3}},
  "headroom": {"cpu": 6, "mem_gib": 9},
  "critical": false
}
```

Each `usage` entry refers to a running or cancelling request. Supply its
average CPU rate over the window and current memory usage. An omitted
running ID retains its last measurement, resets its valid-sample streak and
pauses admissions until measured or finished. An explicit zero is a valid
measurement. `critical: true` pauses admissions until explicitly cleared.

`headroom` is the host's additional capacity **after** foreground reserves,
already reflecting measured usage. For each resource the simulator sets
the managed ceiling to the smaller of configured capacity and headroom plus
measured usage. The initial ceiling equals capacity. An omitted headroom
keeps the previous ceiling, modeling unchanged external demand. A sample
missing any running request also keeps the previous ceiling and blocks
admission. Partial measurements cannot separate managed and external use.

For example, if `a` has an initial claim of 6 CPU units and 8 GiB and
the configured budget is at least 7 CPU units and 12 GiB, the sample above
leaves 1 CPU unit and 4 GiB during ramp-up. The host already sees 1 CPU unit
and 3 GiB, so the remaining unseen claims are 5 CPU units and 5 GiB.
The model separates peak memory from sampled CPU use as in
[ToolSched, section 3](https://arxiv.org/html/2611.05269v1).
A delayed thread burst can exceed the estimate.

### Policy

| Field | Default | Effect |
| --- | --- | --- |
| `first_wave` | `true` | Budget the larger of declared and measured CPU until two consecutive valid readings, then use measured CPU. Memory always uses the larger of peak claim and current usage. |
| `root_fairness` | `true` | Select a least-served project, then a least-served root within it. Arrival order breaks ties. |
| `lookahead` | `true` | Where possible leave room for the earliest ready, nonconflicting other root's smallest option. If both minima cannot fit, the selected request can still run. |
| `interactive` | `false` | Permit one interactive preference when background work is eligible, then return to ordinary selection. A protected ready request wins first. |
| `bypass` | `1` | Limit later starts that consume the oldest blocked request's scarce CPU or memory. Zero protects it immediately. |
| `project_weights`, `root_weights` | Empty maps | Divide service by a label's weight, an integer from 1 to 1000. Unlisted labels have weight 1. A root weight applies in each project where that name appears. |

The `first_wave: false` control charges at most one CPU unit per unsampled
launch, then follows measurements. The selected option must still fit the
current room at admission. This simple control can admit more declared CPU
than the budget and does not reproduce Ripsaw's full feedback algorithm.

CPU service follows the idea of [Ripsaw's weighted accounting](https://github.com/shreeve/ripsaw/blob/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6/internal/pool/pool.go#L645-L789).
Each simulated start temporarily adds one CPU second to both accounts.
The first valid reading or confirmed finish removes that charge once.
At each sample prior measured service decays with a two-second half-life,
then the simulator adds the measured CPU rate times the window length.
An unsampled task contributes no measured history after it finishes.

The bypass rule takes inspiration from [qex's reservation policy](https://github.com/stephenc/qex/blob/dc0ad26a84875c8e9d4b9bcb7bc195a707b45301/src/sched.rs#L1411-L1462).
Only a shortage that managed work can resolve creates a reservation.
An external shortage or occupied exclusive name cannot freeze unrelated work.
A memory-free option can pass a memory-only reservation. No rule promises a
wall-clock start time.

## Reading and validating results

`starts` records the chosen options and one-based event numbers. Each
`steps` entry shows newly started IDs, remaining budget and waiting requests
with `blocked_by` and bypass counts. Reasons include `cpu`, `memory`,
`exclusive`, `reserved`, `host_headroom`, `critical` and `sample_missing`.
The final `running`, `cancelling` and `waiting` lists describe disjoint sets.
An input may deliberately end with unfinished work.

Use UTF-8 JSON with lowercase field names, no duplicate keys or nulls, and
case-sensitive labels of 1–96 bytes without whitespace or control characters.
Resource values and sample durations support six decimal places and a maximum
of 1,000,000. Traces are limited to 1 MiB, 1,024 events and 256 requests.
Invalid input produces an error with no partial report. To rerun the checks,
use `go test ./packages/cli/internal/replay`.

The simulator covers a single pool and assumes all requests are authorized
and ready. It models no actual process startup, dependencies, retries, disk
pacing, kernel limits, jobserver tokens, or learned profiles. Verify real
execution separately with the [tool adapters](adapters.md).
