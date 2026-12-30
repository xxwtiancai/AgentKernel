import { implement, review } from "./business.mjs";
import { createTeam, run as execute } from "agentkernel-scheduler/v2";

export async function run(input) {
  const team = createTeam({ agents: { implement, review }, concurrency: 1 });
  return execute(team, { series: [{ to: "implement", input }, { to: "review" }] });
}
