import type { Approval, ApprovalCall, ApprovalEvidence, ApprovalFact, Domain, DomainEvent, Facts } from "agentkernel-scheduler/v2";

function pending(state: Domain, facts: Facts, proof: ApprovalEvidence, call: ApprovalCall) {
  const event = { schema: 2, scope: proof.scope, actor: proof.principal, id: "attempt",
    fact: { kind: "approval", command: { kind: "consume", id: "write", call } },
  } as const satisfies DomainEvent;
  const trusted = { ...facts, approval: proof } satisfies Facts;
  const records: readonly Approval[] = state.approvals ?? [];
  for (const item of records) {
    if (item.status === "consumed") {
      const duration: "once" = item.effective.duration;
      void [item.use.basis, duration];
    }
    if (item.status === "pending") {
      // @ts-expect-error A pending request has no effective grant.
      void item.effective;
    }
  }
  // @ts-expect-error A model cannot attest that a human issued its decision.
  const forgery: ApprovalFact = { kind: "approval", command: { kind: "allow", id: "write", untilMs: 1, source: "human" } };
  // @ts-expect-error A consumption needs the exact execution binding.
  const unbound: ApprovalFact = { kind: "approval", command: { kind: "consume", id: "write" } };
  return { event, trusted, forgery, unbound };
}
void pending;
