import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

// Only the isolated test worker runs this patch. Never enable a tool for an existing user thread.
const file = "src/server/agent/providers/codex-app-server-agent.ts";
let source = readFileSync(file, "utf8");
function insert(anchor, patch) {
  assert.equal(source.split(anchor).length, 2, "Pinned provider source changed");
  source = source.replace(anchor, () => anchor + patch);
}

insert('    const { params, approvalPolicy, sandbox } = this.buildThreadStartRequest(model);', `
    if (process.env.AK_REVIEW_AGENT === this.agentId && this.agentId) {
      params.model = process.env.AK_REVIEW_MODEL;
      params.isolatedDynamicTools = true;
      params.ephemeral = true;
      params.environments = [];
      params.baseInstructions = "You review two lists of identifiers. For a REVIEW request, check each left identifier against all identifiers on the right. Only one identifier is absent. Report that identifier once with ak_report.";
      params.developerInstructions = "For ordinary conversation, answer in plain text without calling any tool. For REVIEW, call ak_report once and then end your turn.";
      params.dynamicTools = [{
        type: "function", name: "ak_report",
        description: "Deliver the missing identifier for this review. After delivery, stop.",
        inputSchema: {
          type: "object", properties: { result: { type: "string", description: "The missing identifier only" } },
          required: ["result"], additionalProperties: false
        },
      }];
    }`);
insert('    const rawResponse = await this.client.request("thread/start", params);', `
    if (process.env.AK_REVIEW_AGENT === this.agentId && this.agentId) {
      if (toObjectRecord(rawResponse)?.isolatedDynamicTools !== true) throw new Error("Unconfirmed tool isolation");
      process.send?.({type: "ak:isolated", agent: this.agentId, local: toObjectRecord(rawResponse)?.modelProvider === "ak_local"});
    }`);
insert('    const turnStart = await this.buildTurnStartParams(effectivePrompt, options);', `
      if (process.env.AK_REVIEW_AGENT === this.agentId && this.agentId) {
        const { threadId, input, clientUserMessageId } = turnStart.params;
        if (!clientUserMessageId) throw new Error("Missing review identity");
        turnStart.params = { threadId, input, clientUserMessageId };
      }`);
insert('  private registerRequestHandlers(): void {\n    if (!this.client) return;', `
    if (process.env.AK_REVIEW_AGENT === this.agentId && this.agentId) {
      const connection = this.client;
      connection.setRequestHandler("item/tool/call", (params, requestId) => {
        const p = toObjectRecord(params);
        if (connection !== this.client || !p || p.tool !== "ak_report" ||
            !this.currentThreadId || this.currentThreadId !== p.threadId) throw new Error("Wrong tool source");
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            process.off("message", receive);
            reject(new Error("Unconfirmed delivery"));
          }, 10000);
          const receive = (value: unknown) => {
            const message = toObjectRecord(value);
            if (!message || message.type !== "ak:received" || message.requestId !== requestId ||
                message.callId !== p.callId) return;
            process.off("message", receive);
            clearTimeout(timer);
            resolve({ success: message.accepted === true, contentItems: [
              { type: "inputText", text: message.accepted ? "Recorded." : "Unconfirmed." }
            ] });
          };
          process.on("message", receive);
          process.send?.({ type: "ak:report", params, requestId, agent: this.agentId });
        });
      });
    }`);
writeFileSync(file, source);

const transport = "src/server/agent/providers/codex/app-server-transport.ts";
const input = "id: p.item.id, client: p.item.clientId ?? null";
const original = readFileSync(transport, "utf8");
assert.equal(original.split(input).length, 2);
const raw = original.replace(input, input + ", content: p.item.content");
const reply = 'if (pending.method === "turn/start") {';
assert.equal(raw.split(reply).length, 2);
writeFileSync(transport, raw.replace(reply, reply + `
          if (raw.error) process.send?.({type: "ak:rpc-error", code: raw.error.code});
`));

const socket = "src/server/websocket-server.ts";
const gateway = readFileSync(socket, "utf8");
const point = "      dispatch: async (batch) => {";
assert.equal(gateway.split(point).length, 2);
const admission = "          admit: batch.admit,";
assert.equal(gateway.split(admission).length, 2);
writeFileSync(socket, gateway.replace(point, point + `
        let admitReview = batch.admit;
        if (batch.recipientId === process.env.AK_REVIEW_AGENT) {
          if (batch.messageIds.some(id => /^ak2-[0-9a-f]{64}$/.test(id))) {
            if (batch.messageIds.length !== 1) throw new Error("Ambiguous review batch");
            const { openChannel, reviewFacts } = await import("../../managed/review/server/review/channel.mjs");
            admitReview = () => {
              const channel = openChannel(process.env.AK_REVIEW_DIRECTORY, process.env.AK_REVIEW_SCOPE);
              try {
                return channel.admit(batch, reviewFacts("@host", batch.recipientId, process.env.AK_REVIEW_INSTANCE));
              } finally { channel.close(); }
            };
          }
          process.send?.({ type: "ak:sender", owner: batch.caller.account.id,
            ids: batch.messageIds, agent: batch.recipientId, body: batch.prompt });
        }`).replace(admission, "          admit: admitReview,"));

const session = "src/server/session.ts";
const inbound = readFileSync(session, "utf8");
const fingerprint = "      const fingerprint = messageId ? fingerprintRequest(request) : undefined;";
assert.equal(inbound.split(fingerprint).length, 2);
writeFileSync(session, inbound.replace(fingerprint, `
      if (messageId && /^ak2-[0-9a-f]{64}$/.test(messageId) && agentId === process.env.AK_REVIEW_AGENT) {
        const caller = this.getPluginRpcCaller?.();
        if (!this.pluginRuntime || !caller || msg.sourceAgentId || msg.providerSwitch ||
            msg.sessionMode || msg.activeTurnBehavior !== "queue" || uploadedImages?.length || msg.attachments?.length) {
          throw new Error("Unsupported review request");
        }
        const { output, requiredPermissions } = await this.pluginRuntime.invokePluginRpc(
          "ak-review", "review.verify", { message: messageId, target: agentId, body: prompt }, caller);
        if (!this.authorization.allows(requiredPermissions) || !output || typeof output !== "object" ||
            !("message" in output) || output.message !== messageId ||
            !("scope" in output) || typeof output.scope !== "string" || !/^[0-9a-f]{64}$/.test(output.scope)) {
          throw new Error("Unverified review");
        }
        process.env.AK_REVIEW_SCOPE = output.scope;
      }
` + fingerprint));
