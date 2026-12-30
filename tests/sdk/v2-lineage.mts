import { planFollowUp, type FollowUpAuthority, type FollowUpPlan, type FollowUpRequest, type LineageSnapshot } from "agentkernel-scheduler/v2";

const version = { scope: "project", revision: 2, epoch: 1 };
const snapshot: LineageSnapshot = {
  ...version, complete: true, dispatches: [
    { id: "A", previous: null, status: "completed", worker: true, federated: false },
    { id: "B", previous: "A", status: "failed", worker: false, federated: false },
  ],
  resources: [{ id: "terminal", origin: "A", owner: "A", former: [] }],
};
const auth: FollowUpAuthority = { ...version, allowedDispatches: ["A", "B"] };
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
