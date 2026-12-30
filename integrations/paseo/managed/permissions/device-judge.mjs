import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function expected(managed) {
  return {
    distinctAccounts: true, terminalOffered: true, visible: ["child"], refused: ["self", "peer"],
    revoked: "access_denied", pendingAfterRevocation: true,
    response: "deny", providerPendingAfterAnswer: false, managerPendingAfterAnswer: false,
    agentSubstitution: managed ? "refused" : "consumed",
    protectedPending: managed, peerPending: true, tokenAfterClose: 401, modelRequests: 0,
    gates: managed ? ["deny", null] : [],
    ...(managed ? { pendingAfterOwner: true,
      policy: { matchingRule: "allow", namedPending: true, automaticDenial: true } } : {}),
  };
}

function judge(value, managed) {
  assert.deepEqual(value, expected(managed));
}

if (process.argv[2]) {
  for (const side of ["native", "managed"]) {
    const row = JSON.parse(readFileSync(process.argv[2] + "/" + side + ".json"));
    judge(row, side === "managed");
  }
  console.log(JSON.stringify({ namedResponse: true, rejectedAgentSubstitution: true }));
} else {
  let rejected = 0;
  for (const managed of [false, true]) {
    const row = expected(managed);
    judge(structuredClone(row), managed);
    const faults = [
      x => x.visible.push("peer"), x => x.refused.pop(),
      x => { x.protectedPending = !x.protectedPending; }, x => { x.modelRequests++; },
      x => { x.response = "allow"; }, x => { x.providerPendingAfterAnswer = true; },
      x => { x.pendingAfterRevocation = false; }, x => { x.tokenAfterClose = 200; },
      x => { x.peerPending = false; }, x => { x.gates = [null, "deny"]; },
      x => { x.agentSubstitution = managed ? "consumed" : "refused"; },
      x => { x.revoked = "timeout"; }, x => { x.distinctAccounts = false; },
    ];
    if (managed) faults.push(
      x => { x.pendingAfterOwner = false; },
      x => { x.policy.namedPending = false; }, x => { x.policy.automaticDenial = false; },
      x => { x.policy.matchingRule = "deny"; },
    );
    for (const corrupt of faults) {
      const bad = structuredClone(row);
      corrupt(bad);
      assert.throws(() => judge(bad, managed), assert.AssertionError);
      rejected++;
    }
  }
  console.log(JSON.stringify({ equivalent: true, rejected }));
}
