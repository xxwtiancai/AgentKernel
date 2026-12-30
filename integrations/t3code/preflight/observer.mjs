import { decidePart } from "agentkernel-scheduler/v2";

export function observeCompletion(parent, task, status, archived, deleted) {
  if (!parent || !task) throw new TypeError("Missing parent run or task");
  const holds = [];
  if (archived) holds.push({ task: parent, id: "archived" });
  if (deleted) holds.push({ task: parent, id: "deleted" });
  return decidePart({
    kind: "readiness", task: parent, holds, gates: [],
    dependencies: [{ id: task, status: status === "completed" ? "succeeded" : "blocked" }],
  }).kind;
}
