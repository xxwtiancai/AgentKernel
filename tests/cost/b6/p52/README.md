# B6 P52 native checkpoint recovery

The [hosted job](../../../../.github/workflows/p52-origin.yml) measures a narrow [P52.S and P52.R case](../../../../docs/roadmap/agentkernel-v2-projects.md#p52). Both branches start in the same superstep. A failed or interrupted branch must resume without rerunning its successful sibling.

## Frozen source

The original [LangGraph 50690188](https://github.com/langchain-ai/langgraph/tree/5069018864d5f07dd862dce5deceed63de5523da) checkout supplies [StateGraph 1.3.6](https://github.com/langchain-ai/langgraph/blob/5069018864d5f07dd862dce5deceed63de5523da/libs/langgraph/pyproject.toml) and [SqliteSaver 3.2.0](https://github.com/langchain-ai/langgraph/blob/5069018864d5f07dd862dce5deceed63de5523da/libs/checkpoint-sqlite/langgraph/checkpoint/sqlite/__init__.py). The job verifies the upstream MIT licenses, commit and [source hashes](source.sha256). It imports the original editable package paths and checks the loaded module locations. AgentKernel is absent from the observer and the graph's Python environment.

[locked.py](locked.py) selects the two runtime dependency trees in the [upstream lock](https://github.com/langchain-ai/langgraph/blob/5069018864d5f07dd862dce5deceed63de5523da/libs/langgraph/uv.lock) for CPython 3.13.18 on Linux x64. Unknown markers, duplicate package choices or unpinned wheels stop preparation. The temporary environment uses the runner's Python and pip. Runtime processes run without network access or model credentials.

## Observations

[The workload](workload.json) starts at 100 cents. Two concurrent line items add 250 and 225. The observer checks the worker output, exit signal, reopened SQLite state and exact invoice bytes. It runs the [damaged trace controls](controls.py) before loading the graph. Each trial starts with a separate directory and database.

- The normal trial checks that both nodes see 100 and the joining node writes one invoice for 575 cents.
- Three failure trials raise a business exception on the right branch after the left line is observed. The process dies after the exception reaches the caller. A fresh process inspects the checkpoint. Another calls `invoke(None, config)`.
- Three interruption trials use a named question about the unit. The process dies after the graph returns its interrupt. A fresh worker uses the stored interrupt ID and the answer `cents`. This is a machine input.

The [upstream recovery test](https://github.com/langchain-ai/langgraph/blob/5069018864d5f07dd862dce5deceed63de5523da/libs/langgraph/tests/test_pregel.py#L936-L1042) distinguishes the latest progress from the committed step. The probe expects 350 in the live view, 100 at the explicit checkpoint ID and no invoice before resumption. Only the right branch may rerun. It still sees 100. A final process must observe 575 and no outstanding work.

## Evidence and scope

Keep `controls.log`, `environment.txt`, `source.sha256`, `requirements.txt`, `wheels.json`, `dependencies.txt`, `upstream.patch`, `cost.tsv`, `verdict.json`, `whole.time`, the trial directories and `SHA256SUMS`. Each process time includes interpreter startup, imports, SQLite access and recording. Timing has no speedup interpretation. Missing records or failed trials prevent A1 from reusing A0. A passing A0 has zero native changes on this common scope, so a percentage reduction has no denominator.

This case uses synchronous durability and a single outstanding interrupt. Process termination follows the durable return or error. Power loss during checkpoint writes, other durability modes, historical forks, strict multi-interrupt routing and full P52 coverage remain outside this result.
