import { readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import assert from "node:assert/strict";

const root = resolve("src/server");
writeFileSync(root + "/ak-hit.ts", `
import { appendFileSync } from "node:fs";
export const positive = process.env.AK_TRIAL === "control";
export function hit(event: string, scheduleId: string, runId?: string) {
  appendFileSync(process.env.AK_PROBE_FILE!, JSON.stringify({event, scheduleId, runId}) + "\\n");
}
`, { flag: "wx" });

function patch(file, changes) {
  const path = root + "/" + file;
  let text = readFileSync(path, "utf8");
  for (const [needle, addition] of changes) {
    assert.equal(text.split(needle).length, 2, file + " insertion point: " + needle);
    text = text.replace(needle, () => needle + addition);
  }
  const probe = relative(dirname(path), root + "/ak-hit.js");
  writeFileSync(path, 'import { hit, positive } from "' + (probe.startsWith(".") ? probe : "./" + probe) + '";\n' + text);
}

patch("schedule/service.ts", [
  ["        runId = randomUUID();", '\n        hit("runId", schedule.id, runId);'],
  ["      const runId = randomUUID();", '\n      hit("runId", schedule.id, runId);'],
  ["  ): Promise<ScheduleExecutionResult> {", `
    hit("runner", schedule.id, runId);
    if (positive) {
      const caller = defaultScheduleCaller(schedule.id);
      try {
        await this.createAgent({ kind: "mcp", provider: "claude", title: "control", subscribe: false,
          labels: { "paseo.schedule-id": schedule.id, "paseo.schedule-run": runId }, caller });
        throw new Error("Unexpected create");
      } catch (error) {
        if (error.message !== "PA09 creation blocked") throw error;
      }
      await this.agentManager.runAgent(runId, "", { caller });
      throw new Error("Unexpected execution");
    }`],
]);
patch("agent/create-agent/create.ts", [
  ["  input: CreateAgentCommandInput,\n): Promise<CreateAgentCommandResult> {", `
  hit("createAgent", input.caller?.origin?.scheduleId, input.labels?.["paseo.schedule-run"]);
  throw new Error("PA09 creation blocked");`],
]);
patch("agent/agent-manager.ts", [
  ["  async runAgent(\n    agentId: string,\n    prompt: AgentPromptInput,\n    options?: AgentPromptSubmissionOptions,\n  ): Promise<AgentRunResult> {", `
    hit("runAgent", options?.caller?.origin?.scheduleId, agentId);
    throw new Error("PA09 execution blocked");`],
]);
patch("schedule/store.ts", [
  ["    await writeJsonFileAtomic(filePath, persisted);",
    '\n    hit("write:" + persisted.status + ":" + persisted.runs.length, persisted.id);'],
]);
patch("agent/agent-messages/internal/sqlite-store.ts", [
  ["  const seq = recipientRow?.next_seq ?? 1;", '\n  hit("queueId", message.recipientId);'],
  ["  insertQueueRow({ sql, record });", '\n  hit("enqueue", message.recipientId);'],
  ['          "DELETE FROM agent_message_queue_items WHERE recipient_id = ? AND id_json = ?",\n          recipientId,\n          encodeText(id),\n        );',
    '\n        hit("withdraw", recipientId);'],
]);
patch("bootstrap.ts", [
  ["    const agentMessageQueueStore = createSqliteAgentMessageQueueStore(database);", `
    if (positive) {
      const recipientId = process.env.AK_SCHEDULE_ID!;
      const inserted = await agentMessageQueueStore.enqueue({
        recipientId, id: "probe", fingerprint: "probe", text: "", enqueuedAt: new Date().toISOString(),
        attachments: [], source: null, unarchive: false, clearPendingPermissions: false,
        urgency: null, held: true,
      });
      if (inserted.status !== "inserted") throw new Error("PA09 control did not enqueue");
      const result = await agentMessageQueueStore.withdraw(recipientId, "probe");
      if (result.status !== "withdrawn") throw new Error("PA09 control did not withdraw");
    }`],
]);
