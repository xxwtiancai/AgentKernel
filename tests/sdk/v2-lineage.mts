import { planFollowUp, type FollowUpAuthority, type FollowUpPlan, type FollowUpRequest,
  type LineageDispatch, type LineageSnapshot } from "agentkernel-scheduler/v2";
import { resolveWorkerLineageFacts, selectWorkerFollowUpPlan } from "./v2-lineage-origin.mjs";

const version = { scope: "project", revision: 2, epoch: 1 };
const snapshot: LineageSnapshot = {
  ...version, complete: true, dispatches: [
    { id: "A", previous: null, status: "completed", worker: true, federated: false },
    { id: "B", previous: "A", status: "failed", worker: false, federated: false },
  ],
  resources: [{ id: "terminal", origin: "A", owner: "A", former: [] }],
};
const auth: FollowUpAuthority = { ...version, allowedDispatches: ["A", "B", "C"] };
const request: FollowUpRequest = { dispatch: "A", type: "dispatch" };
const plan: FollowUpPlan = planFollowUp(snapshot, request, auth);
if (plan.kind !== "start" || plan.dispatch !== "B" || plan.resource !== "terminal") {
  throw new Error("Expected the current receiver and its inherited terminal");
}
if (false) {
  // @ts-expect-error A message cannot authorize its own dispatch.
  planFollowUp(snapshot, request);
  // @ts-expect-error A missing destination cannot nominate a worker.
  const missing: FollowUpPlan = { kind: "start" };
  void missing;
}

function compare(view: LineageSnapshot, dispatch: string, type: FollowUpRequest["type"]) {
  const rows = view.dispatches.map(row => ({ ...row, follow_up_of_dispatch_id: row.previous }));
  const resources = view.resources.map(row => ({
    ...row, owner_dispatch_id: row.owner, origin_dispatch_id: row.origin,
  }));
  const byId = (id: string) => rows.find(row => row.id === id);
  const source = selectWorkerFollowUpPlan<(typeof rows)[number], (typeof resources)[number]>(
    byId(dispatch),
    () => resolveWorkerLineageFacts({
      dispatch: byId,
      followUp: id => rows.find(row => row.previous === id),
      ownedResource: id => resources.find(row => row.owner === id),
      formerResource: id => resources.find(row => row.former.includes(id)),
    }, dispatch),
    type, id => byId(id)?.federated === true, id => byId(id)?.worker === true,
  );
  const expected = source?.kind === "start"
    ? { kind: "start", dispatch: source.latest.id, resource: source.resource?.id }
    : source ?? { kind: "mailbox", dispatch };
  const actual = planFollowUp(view, { dispatch, type }, auth);
  if (actual.kind === "unknown" || actual.kind !== expected.kind ||
      actual.dispatch !== ("dispatchId" in expected ? expected.dispatchId : expected.dispatch) ||
      (actual.kind === "start" && actual.resource !== ("resource" in expected ? expected.resource : undefined))) {
    throw new Error(JSON.stringify({ view, dispatch, type, expected, actual }));
  }
}

const statuses: LineageDispatch["status"][] = ["pending", "dispatched", "completed", "failed", "circuit_broken"];
const types: FollowUpRequest["type"][] = [
  "status", "dispatch", "worker_done", "merge_ready", "escalation", "handoff", "decision_gate", "question", "heartbeat",
];
let checked = 0;
let inherited = 0;
for (const status of statuses) for (const worker of [true, false]) for (const federated of [true, false]) {
  const first: LineageDispatch = { id: "A", previous: null, status: "completed", worker: true, federated: false };
  const latest: LineageDispatch = { id: "B", previous: "A", status, worker, federated };
  const transferred = { id: "term", owner: "B", origin: "A", former: ["A"] };
  const shapes: LineageSnapshot[] = [
    { ...snapshot, dispatches: [first, latest], resources: [] },
    { ...snapshot, dispatches: [first, latest] },
    { ...snapshot, dispatches: [first, latest], resources: [transferred] },
    { ...snapshot, dispatches: [first, { ...latest, previous: null }], resources: [transferred] },
  ];
  for (const view of shapes) for (const address of ["A", "B"]) for (const type of types) {
    compare(view, address, type);
    checked++;
  }
  const three: LineageSnapshot = {
    ...snapshot,
    dispatches: [...snapshot.dispatches, { ...latest, id: "C", previous: null }],
    resources: [{ ...transferred, owner: "C" }],
  };
  for (const address of ["A", "B", "C"]) for (const type of types) {
    compare(three, address, type);
    inherited++;
  }
}
console.log("OR07 matching valid Orca decisions", checked);
console.log("OR07 matching three-dispatch transfers after failed follow-up", inherited);
