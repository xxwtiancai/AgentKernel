import { once } from "node:events";
import { openAdoption } from "./adopt.mjs";

const [{ directory, scope, agent, instance, ticket, actor }] = await once(process, "message");
const app = openAdoption(directory, scope, agent, instance);
try {
  const next = once(process, "message");
  process.send({ mode: app.policy().mode, generation: app.policy().generation });
  await next;
  try {
    app.claim(ticket.message, actor, ticket.body);
    process.send("reclaimed");
  } catch (error) {
    process.send(error.code ?? "error");
  }
} finally {
  app.close();
  process.disconnect();
}
