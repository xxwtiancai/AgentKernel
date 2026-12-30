import { createTeam, step } from "agentkernel-scheduler/v2";

const implement = (input: string) => ({ patch: input.trim() });
const review = async (input: { patch: string }) => ({ accepted: input.patch === "fix" });
const team = createTeam({ agents: { implement, review }, concurrency: 1 });
const first = await team.delegate({ to: "implement", input: " fix " });
const change: { patch: string } = await first.result();
const second = await team.delegate({ to: "review", input: change, key: "review-1" });
const result: { accepted: boolean } = await second.result();
if (!result.accepted) throw new Error("The reviewer did not receive the patch");

function invalidCalls() {
  // @ts-expect-error The target must name a registered agent.
  team.delegate({ to: "missing", input: "fix" });
  // @ts-expect-error The reviewer requires the implementation result.
  team.delegate({ to: "review", input: "raw text" });
  // @ts-expect-error The implementation result is not a review.
  const wrong: Promise<{ accepted: boolean }> = first.result();
  // @ts-expect-error A step must return an explicit operation.
  step(() => ({ patch: "ordinary value" }));
}
