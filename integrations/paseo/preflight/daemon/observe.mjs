import { decidePart } from "agentkernel-scheduler/v2";

export function observe({ id, status }) {
  const holds = status === "paused" ? [{ id: "pause", task: id }] : [];
  return decidePart({ kind: "readiness", task: id, dependencies: [], gates: [], holds }).kind;
}
