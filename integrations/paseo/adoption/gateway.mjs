import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { assessReport } from "agentkernel-scheduler/v2";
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

export async function dispatchReview(home, serverId, instance, batch, resolve, admit, observed) {
  const { recipientId: agent, caller, messageIds, prompt } = batch;
  const [message] = messageIds;
  const account = () => {
    const live = resolve();
    if (!live || live.id !== caller.account.id || live.service || caller.account.service) return null;
    return { ...caller.account, permissions: live.permissions };
  };
  const sender = account();
  requireReview(messageIds.length === 1 && !batch.providerSwitch && !batch.sessionMode &&
    !batch.uploadedImages.length && sender?.permissions.includes("workspace.write") &&
    sender.permissions.includes("workspace.read"));
  const scope = activeScope(home, serverId);
  const directory = root(home);
  const adoption = openAdoption(directory, scope, agent, instance);
  try {
    const job = adoption.claim(message, sender, prompt);
    requireReview(adoption.admit(job, admit));
    const { claimId, generation, task, owner, artifact } = job;
    const { stdout } = await execute(process.execPath, [fileURLToPath(new URL("./receiver.mjs", import.meta.url)),
      directory, scope, agent, instance, JSON.stringify({ claimId, generation, task, owner, artifact, message })],
    { timeout: 5000, env: {}, maxBuffer: 262144 });
    const result = JSON.parse(stdout);
    const decision = adoption.capture(job, result, account());
    if (job.mode === "managed") observed?.({ message, claimId, decision });
    requireReview(decision === "apply");
    return { disposition: "turn_started", started: Promise.resolve() };
  } finally {
    adoption.close();
  }
}

function activeScope(home, serverId) {
  const settings = JSON.parse(readFileSync(join(home, "plugin-settings", "ak-review", "installation.json"), "utf8"));
  requireReview(serverId && settings.version === 1 && typeof settings.values?.id === "string");
  return hash(JSON.stringify([serverId, settings.values.id]));
}

export function checkAcknowledgment(home, serverId, agent, instance, caller, input) {
  const account = caller?.account;
  const unavailable = authorized => assessReport(null, { authorized, current: null });
  if (!caller?.origin?.sessionId || caller.origin.agentId || account?.service !== false ||
      !account.permissions.includes("workspace.write") || !account.permissions.includes("workspace.read")) return unavailable(false);
  if (!input || typeof input.id !== "string" ||
      Object.keys(input).some(key => !["id", "task", "binding", "body"].includes(key))) return unavailable(true);
  const scope = activeScope(home, serverId);
  const directory = root(home);
  const db = new DatabaseSync(join(directory, "operations.sqlite"), { readOnly: true });
  let record;
  try {
    const query = `SELECT item FROM local_review_jobs JOIN local_review_policy USING(scope)
      WHERE scope=? AND agent=? AND instance=? AND `;
    const match = typeof input.task === "string"
      ? db.prepare(query + "task=?").get(scope, agent, instance, input.task)
      : db.prepare(query + "json_extract(item, '$.notification')=?").get(scope, agent, instance, input.id);
    if (!match) return unavailable(true);
    record = JSON.parse(match.item);
    if (record.owner !== account.id) return unavailable(false);
    if (record.mode !== "managed" || !record.reportBinding) return unavailable(true);
  } finally {
    db.close();
  }
  const bare = Object.keys(input).length === 1;
  if (!bare && (typeof input.task !== "string" || typeof input.body !== "string" || !input.binding)) return unavailable(true);
  const notice = bare
    ? { id: input.id, task: record.task, body: record.output, binding: record.reportBinding }
    : input;
  const app = openAdoption(directory, scope, agent, instance);
  try {
    return app.assessAck(account, notice, notice);
  } finally {
    app.close();
  }
}

export async function acknowledge(device, ticket, notice) {
  const response = await device.invokePluginRpc("ak-review", "review.ack",
    { id: notice.id, task: ticket.task, binding: ticket.binding, body: notice.body });
  requireReview(["applied", "duplicate", "denied", "unknown", "stale", "conflict"].includes(response.status));
  return response.status === "applied" ? "apply" : response.status;
}
