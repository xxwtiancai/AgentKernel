import { Scheduler } from "agentkernel-scheduler";

export function create({ slots, perLane, pending, timeoutMs }) {
  const queue = new Scheduler(slots, {
    perSession: perLane,
    maxWaiting: pending,
    waitTimeoutMs: timeoutMs,
  });
  return {
    schedule: (lane, task) => queue.run(lane, task),
    refusal(error) {
      if (error.code === "queue_full") return "full";
      if (error.code === "queue_timeout") return "timeout";
      throw error;
    },
  };
}
