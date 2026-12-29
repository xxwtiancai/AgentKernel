import { Scheduler, type Status } from "agentkernel-scheduler";

const q = new Scheduler(2);
const num: number = await q.run("agent", () => Promise.resolve(3), { weight: 2 });
const text: string = await q.run("user", () => "review");
const state: Status = q.status();
q.resize(4);
// @ts-expect-error An already running promise is too late to schedule.
q.run("agent", Promise.resolve(1));
