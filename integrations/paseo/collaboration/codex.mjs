import assert from "node:assert/strict";
import { readFileSync, writeFileSync, realpathSync } from "node:fs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.ok(realpathSync(".").startsWith(realpathSync(process.env.RUNNER_TEMP) + "/"));
const file = "src/server/agent/providers/codex-app-server-agent.ts";
let code = readFileSync(file, "utf8");
function after(anchor, extra) {
  assert.equal(code.split(anchor).length, 2);
  code = code.replace(anchor, () => anchor + extra);
}
after('    const { params, approvalPolicy, sandbox } = this.buildThreadStartRequest(model);', `
    if (this.agentId && this.agentId === process.env.AK_CODEX_AGENT) {
      params.model = process.env.AK_REVIEW_MODEL;
      params.isolatedDynamicTools = true;
      params.ephemeral = true;
      params.environments = [];
      params.dynamicTools = [];
      const csv = process.env.AK_REVIEW_TASK === "export";
      params.baseInstructions = csv
        ? "You are a JavaScript developer. Repair the CSV exporter based on the actual files in the user's request."
        : "You are a TypeScript developer. Solve the code problem solely from the supplied text.";
      params.developerInstructions = csv
        ? "Return only the requested three const declarations. The editor applies them to the working tree. No tools or explanations."
        : "Give only the requested one-line return statement. Do not invoke tools.";
    }`);
after('    const rawResponse = await this.client.request("thread/start", params);', `
    if (this.agentId && this.agentId === process.env.AK_CODEX_AGENT) {
      const frame = toObjectRecord(rawResponse);
      if (frame?.isolatedDynamicTools !== true || frame.modelProvider !== "ak_local") {
        throw new Error("Unverified Codex isolation");
      }
      process.send?.({type: "ak:isolated", agent: this.agentId, local: true});
    }`);
after('    const turnStart = await this.buildTurnStartParams(effectivePrompt, options);', `
      if (this.agentId && this.agentId === process.env.AK_CODEX_AGENT) {
        const { threadId, input, clientUserMessageId } = turnStart.params;
        if (!clientUserMessageId) throw new Error("Missing Codex input identity");
        turnStart.params = { threadId, input, clientUserMessageId };
      }`);
writeFileSync(file, code);
const transport = "src/server/agent/providers/codex/app-server-transport.ts";
code = readFileSync(transport, "utf8");
after('    if (isJsonRpcNotification(raw)) {', `
      if (raw.method === "item/completed" && isRecord(raw.params) && isRecord(raw.params.item) &&
          raw.params.item.type === "agentMessage") {
        process.send?.({ type: "ak:answer", value: {
          pid: this.child.pid, thread: raw.params.threadId, turn: raw.params.turnId,
          id: raw.params.item.id, text: raw.params.item.text,
        } });
      }`);
after('id: p.item.id, client: p.item.clientId ?? null', ', content: p.item.content');
writeFileSync(transport, code);
