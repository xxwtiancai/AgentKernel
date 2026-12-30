import { once } from "node:events";
import { openStore } from "agentkernel-scheduler/sqlite";

const [, , file, scope] = process.argv;
const [{ command, facts }] = await once(process, "message");
const store = openStore(file, scope);
try {
  const barrier = once(process, "message");
  process.send(store.read().graph.revision);
  const [phase] = await barrier;
  if (phase !== "commit") throw new Error("Unexpected phase");
  process.send(store.apply(command, facts).outcome);
} finally {
  store.close();
  process.disconnect();
}
