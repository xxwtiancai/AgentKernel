import { appendFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createTeam, step } from "agentkernel-scheduler/v2";
import { sqlite } from "agentkernel-scheduler/sqlite";

export const job = { to: "write", input: { id: 0, title: "  审查  " }, key: "invoice-1" };

function crash(marker) {
  writeSync(1, JSON.stringify(marker));
  process.kill(process.pid, "SIGKILL");
}

export function open(dir, crashDuringWrite = false) {
  function record(event) {
    appendFileSync(join(dir, "receiver.jsonl"), JSON.stringify(event) + "\n", { flush: true });
  }
  return createTeam({
    scope: "test", concurrency: 1, store: sqlite(join(dir, "state.sqlite")),
    agents: {
      write(input, { taskId, attemptId, grant }) {
        const value = { id: input.id, title: input.title.trim() };
        const receipt = { taskId, attemptId, grant, value };
        record(receipt);
        if (crashDuringWrite) crash("after-write");
        return value;
      },
      review: step(({ input, taskId, attemptId, grant, answers }) => {
        const answer = answers.approval;
        record({ taskId, attemptId, grant, answer: answer ?? null });
        return answer === undefined
          ? { kind: "ask", to: "@caller", questionId: "approval", text: "Approve " + input + "?" }
          : { kind: "done", text: input + "/" + answer };
      }),
    },
  });
}

if (import.meta.main) {
  const [, , dir, phase] = process.argv;
  const team = open(dir, phase === "after-write");
  if (phase === "waiting") {
    await team.delegate({ to: "review", input: "v1", key: "review" });
    for (let i = 0; i < 100; i++) {
      const [question] = team.inbox();
      if (question) crash(question);
      await nextTurn();
    }
    throw new Error("No caller question within 100 event-loop turns");
  }
  const handle = await team.delegate(job);
  await handle.result();
  crash("completed");
}
