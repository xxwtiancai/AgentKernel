import type { DomainEvent } from "agentkernel-scheduler/v2";
const edge = { kind: "dependencies", task: "A", epoch: 0, version: "v2", revision: 2,
  add: ["B"], remove: [] } as const satisfies DomainEvent["fact"];

function invalid() {
  const { revision, ...unversioned } = edge;
  // @ts-expect-error A writer must name the graph revision it observed.
  const missing: DomainEvent["fact"] = unversioned;
  // @ts-expect-error A graph edit cannot invent an action.
  const unsupported: DomainEvent["fact"] = { ...edge, lease: "new" };
  void [revision, missing, unsupported];
}
