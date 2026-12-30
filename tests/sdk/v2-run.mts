import { createTeam, run, workflow } from "agentkernel-scheduler/v2";

const team = createTeam({ agents: {
  edit: (input: string) => ({ text: input.trim() }),
  review: async (input: { text: string }) => input.text.length,
} });
const plan = workflow({ series: [{ to: "edit", input: " x " }, { to: "review" }] });
const count: number = await run(team, plan);
const both = await run(team, { parallel: {
  code: { to: "edit", input: " y " },
  tests: { to: "review", input: { text: "test" } },
} });
const patch: string = both.code.text;
const checks: number = both.tests;
const batch: number[] = await run(team, { map: [{ to: "review", input: { text: patch } }], limit: 1 });
if (count !== 1 || patch !== "y" || checks !== 4 || batch[0] !== 1) throw new Error("Wrong workflow result");

function invalidCalls() {
  // @ts-expect-error A job must name a registered member.
  run(team, { to: "missing", input: "code" });
  // @ts-expect-error The first job requires a string.
  run(team, { to: "edit", input: { text: "code" } });
  // @ts-expect-error A map has an explicit bound.
  workflow({ map: [{ to: "edit", input: "x" }] });
}
