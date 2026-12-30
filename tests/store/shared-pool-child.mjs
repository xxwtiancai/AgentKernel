import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { openStore } from "agentkernel-scheduler/sqlite";

const [{ path, scope, options, command, facts, receiver }] = await once(process, "message");
const store = openStore(path, scope, options);
try {
  const commit = once(process, "message");
  process.send(store.read().graph.revision);
  await commit;
  const { actions } = store.apply(command, facts);
  for (const action of actions) {
    const claimed = store.claim(action.id, facts);
    if (claimed) appendFileSync(receiver, JSON.stringify({ scope, ...claimed }) + "\n", { flush: true });
  }
  process.send(actions.length);
} finally {
  store.close();
  process.disconnect();
}
