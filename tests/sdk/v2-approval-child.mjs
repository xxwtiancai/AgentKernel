import { appendFileSync } from "node:fs";
import { once } from "node:events";
import { openStore } from "agentkernel-scheduler/sqlite";

const [{ file, event, effects, authority }] = await once(process, "message");
const store = openStore(file, event.scope);
try {
  const barrier = once(process, "message");
  process.send(store.read().approvals[0].status);
  const [command] = await barrier;
  if (command !== "consume") throw new Error("Unexpected operation");
  const { outcome } = store.apply(event, authority);
  if (outcome === "applied") {
    const { invocation } = event.fact.command.call;
    appendFileSync(effects, JSON.stringify({ event: event.id, invocation }) + "\n", { flush: true });
  }
  process.send(outcome);
} finally {
  store.close();
  process.disconnect();
}
