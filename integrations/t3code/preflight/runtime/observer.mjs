import { decidePart } from "agentkernel-scheduler/v2";

export function observe(refs) {
  return refs.map(({ task, referenced }) => decidePart({
    kind: "readiness", task, dependencies: [], gates: [],
    holds: referenced ? [{ task, id: "live-reference" }] : [],
  }).kind);
}
