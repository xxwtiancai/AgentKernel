import { appendFileSync } from "node:fs";
import { once } from "node:events";
import { openPostgres } from "agentkernel-scheduler/postgres";
import { connect } from "./client.mjs";

const [{ scope, pool, ready, facts, command, receiver }] = await once(process, "message");
const client = await connect();
try {
  const store = await openPostgres(client, scope, { pool });
  const start = once(process, "message");
  process.send({ revision: (await store.read()).graph.revision });
  await start;
  const action = ready ?? (await store.apply(command, facts)).actions[0];
  const claimed = action && await store.claim(action.id, facts);
  if (claimed) {
    appendFileSync(receiver, JSON.stringify({ scope, id: claimed.id, intent: claimed.intent }) + "\n",
      { flush: true });
  }
  process.send({ scope, planned: !!action, executed: !!claimed });
  await store.close();
} finally {
  await client.end();
  process.disconnect();
}
