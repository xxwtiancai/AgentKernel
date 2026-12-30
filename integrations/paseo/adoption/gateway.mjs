import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { hash, openAdoption } from "./adopt.mjs";

const execute = promisify(execFile);
function requireReview(ok) {
  if (!ok) throw new Error("Unavailable review");
}
const root = home => join(home, "plugin-data", "ak-review");

export function preflight(home, caller, message, body, agent, instance) {
  const sender = caller?.account;
  requireReview(caller?.origin?.sessionId && !caller.origin.agentId && sender?.service === false &&
    sender.permissions.includes("workspace.write") && sender.permissions.includes("workspace.read") &&
    /^(?:ak2|l1)-[a-f0-9]{64}$/.test(message));
  const db = new DatabaseSync(join(root(home), "operations.sqlite"), { readOnly: true });
  try {
    const row = db.prepare(`SELECT jobs.item, policy.agent, policy.instance
      FROM local_review_jobs jobs JOIN local_review_policy policy ON jobs.scope=policy.scope
      WHERE jobs.message=?`).get(message);
    requireReview(row && row.agent === agent && row.instance === instance);
    const item = JSON.parse(row.item);
    requireReview(item.owner === sender.id && item.body === body && item.message === message && item.phase !== "refused");
  } finally {
    db.close();
  }
}

export async function dispatchReview(home, serverId, instance, batch, live, admit) {
  const { recipientId: agent, caller, messageIds, prompt } = batch;
  const [message] = messageIds;
  requireReview(messageIds.length === 1 && !batch.providerSwitch && !batch.sessionMode &&
    !batch.uploadedImages.length && caller.account.id === live?.id && live.permissions.includes("workspace.write") &&
    live.permissions.includes("workspace.read"));
  const settings = JSON.parse(readFileSync(join(home, "plugin-settings", "ak-review", "installation.json"), "utf8"));
  requireReview(settings.version === 1 && typeof settings.values?.id === "string");
  const scope = hash(JSON.stringify([serverId, settings.values.id]));
  const directory = root(home);
  const adoption = openAdoption(directory, scope, agent, instance);
  try {
    const job = adoption.claim(message, caller.account, prompt);
    requireReview(adoption.admit(job, admit));
    const { claimId, generation, task, owner, artifact } = job;
    const { stdout } = await execute(process.execPath, [fileURLToPath(new URL("./receiver.mjs", import.meta.url)),
      directory, scope, agent, instance, JSON.stringify({ claimId, generation, task, owner, artifact, message })],
    { timeout: 5000, env: {}, maxBuffer: 262144 });
    const result = JSON.parse(stdout);
    adoption.capture(job, result);
    return { disposition: "turn_started", started: Promise.resolve() };
  } finally {
    adoption.close();
  }
}
