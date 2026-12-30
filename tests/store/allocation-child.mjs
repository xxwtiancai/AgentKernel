import { once } from "node:events";
import { appendFileSync, closeSync, openSync, unlinkSync } from "node:fs";
import { openAllocator } from "agentkernel-scheduler/sqlite";

const [{ path, marker, trace, cycle, identity }] = await once(process, "message");
const queue = openAllocator(path, "shared");
try {
  const ready = once(process, "message");
  process.send(queue.read().pools.find(pool => pool.id === "account").used);
  const [now] = await ready;
  const { grant } = queue.step(cycle, now);
  if (grant && queue.claim(grant, now, identity)) {
    const held = openSync(marker, "wx");
    appendFileSync(trace, JSON.stringify({ grant, pid: process.pid, started: Date.now() }) + "\n", { flush: true });
    const resume = once(process, "message");
    process.send(grant);
    await resume;
    closeSync(held);
    unlinkSync(marker);
  } else {
    process.send(null);
  }
} finally {
  queue.close();
  process.disconnect();
}
