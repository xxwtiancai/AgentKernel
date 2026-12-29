import { Scheduler, type Status } from "agentkernel-scheduler";
import { createTeam, initialSnapshot, plan, type Action, type Fact, type Outgoing } from "agentkernel-scheduler/coordination";

const q = new Scheduler(2);
const num: number = await q.run("agent", () => Promise.resolve(3), { weight: 2 });
const text: string = await q.run("user", () => "review");
const state: Status = q.status();
q.resize(4);
// @ts-expect-error An already running promise is too late to schedule.
q.run("agent", Promise.resolve(1));

const team = createTeam({ concurrency: 1, agents: {
  lead: async t => t.answers.review === undefined
    ? { kind: "ask", questionId: "review", to: "@caller", text: t.input }
    : { kind: "done", text: t.answers.review },
} });
const job = await team.delegate({ to: "lead", input: "ok?" });
const result: Promise<string> = job.result();
const snapshot = initialSnapshot("test");
const decision = plan(snapshot, {
  schema: 1, id: "1", actor: "@host", scope: "test", fact: { kind: "tick" },
}, { admission: "kernel", capacity: 2, eligible: [], nowMs: 0, targets: {} });
const actions: readonly Action[] = decision.actions;
// @ts-expect-error A resolved job ID alone is not a worker result.
createTeam({ concurrency: 1, agents: { worker: async () => "remote-id" } });
// @ts-expect-error Answers must be tied to a question.
const orphan: Outgoing = { kind: "answer", id: "a", body: "a", task: "t", attempt: "x", from: "a", to: "b" };
// @ts-expect-error A handoff needs the previous owner's version.
const handoff: Fact = { kind: "handoff", task: "t", to: "b" };
// @ts-expect-error Workers cannot publish a result as an ordinary message.
const forged: Outgoing = { kind: "result", id: "r", body: "ok", task: "t", attempt: "a", from: "a", to: "b" };
