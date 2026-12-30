import { FairScheduler, QueueFullError, QueueTimeoutError } from "./scheduler.ts";

export function create({ slots, perLane, pending, timeoutMs }) {
  const queue = new FairScheduler(slots, {
    maxPerLane: perLane,
    maxQueued: pending,
    queueTimeoutMs: timeoutMs,
  });
  return {
    schedule: (lane, task) => queue.schedule(lane, task),
    refusal(error) {
      if (error instanceof QueueFullError) return "full";
      if (error instanceof QueueTimeoutError) return "timeout";
      throw error;
    },
  };
}
