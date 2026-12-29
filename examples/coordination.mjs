// No model credentials required. Each worker is an async function supplied by the host.
import { createTeam } from "agentkernel-scheduler/coordination";

const team = createTeam({
  concurrency: 1,
  agents: {
    lead: async ({ input, answers }) => answers.review === undefined
      ? { kind: "ask", to: "reviewer", questionId: "review", text: input }
      : { kind: "done", text: answers.review },
    reviewer: async ({ input }) => ({
      kind: "done",
      text: input.includes("test/") ? "tests included" : "request tests"
    })
  }
});

const a = await team.delegate({ to: "lead", input: "src/export.js" });
const b = await team.delegate({ to: "lead", input: "src/login.js test/login.js" });
console.log(await a.result(), "|", await b.result());
