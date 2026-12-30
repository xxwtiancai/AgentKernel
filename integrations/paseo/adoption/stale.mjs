import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { openAdoption } from "./adopt.mjs";

const [{ directory, scope, agent, instance, ticket, actor }] = await once(process, "message");
const app = openAdoption(directory, scope, agent, instance);
function attempt(operation) {
  try {
    operation();
    return "executed";
  } catch (error) {
    if (error.code !== "stale") throw error;
    return "stale";
  }
}

try {
  const job = app.claim(ticket.message, actor, ticket.body);
  const resume = once(process, "message");
  process.send({ claimId: job.claimId, phase: job.phase, generation: job.generation });
  await resume;
  const replay = once(process, "message");
  const refusal = attempt(() => app.admit(job, () => false));
  let endpoint;
  try {
    execFileSync(process.execPath, [fileURLToPath(new URL("./receiver.mjs", import.meta.url)),
      directory, scope, agent, instance, JSON.stringify(job)], { timeout: 5000, stdio: "pipe" });
    endpoint = "wrote";
  } catch (error) {
    if (!error.stderr?.toString().includes("stale")) throw error;
    endpoint = "stale";
  }
  process.send({ refusal, endpoint });
  const [late] = await replay;
  const negative = attempt(() => app.admit(job, () => false));
  const positive = attempt(() => app.capture(job, late));
  process.send({ negative, positive });
} finally {
  app.close();
  process.disconnect();
}
