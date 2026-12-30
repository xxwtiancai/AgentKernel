import assert from "node:assert/strict";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { sep } from "node:path";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.ok(realpathSync(".").startsWith(realpathSync(process.env.RUNNER_TEMP) + sep));
function edit(path, anchor, replacement) {
  const source = readFileSync(path, "utf8");
  assert.equal(source.split(anchor).length, 2, path + " anchor");
  writeFileSync(path, source.replace(anchor, () => replacement));
}

const ws = "src/server/websocket-server.ts";
const session = "src/server/session.ts";
const group = "/^ak2-[a-f0-9]{64}$/.test(id) && (recipientId";
edit(ws, group, "/^(?:ak2|l1)-[a-f0-9]{64}$/.test(id) && (recipientId");

const key = "      const fingerprint = messageId ? fingerprintRequest(request) : undefined;";
edit(session, key, `
      if (agentId === process.env.AK_REVIEW_AGENT) {
        if (!messageId || msg.sourceAgentId || msg.sourceAgentServerId || msg.providerSwitch ||
            msg.sessionMode || msg.activeTurnBehavior !== "queue" || uploadedImages?.length || msg.attachments?.length) {
          throw new Error("Private review queue only");
        }
        const { preflight } = await import("../../adoption/gateway.mjs");
        preflight(this.paseoHome, this.getPluginRpcCaller?.(), messageId, prompt, agentId, process.env.AK_REVIEW_INSTANCE);
      }
` + key);
const send = "        const send = {\n          agentManager,";
edit(ws, send, `        if (batch.recipientId === process.env.AK_REVIEW_AGENT) {
          const { dispatchReview } = await import("../../adoption/gateway.mjs");
          const account = batch.caller.account;
          try {
            return await dispatchReview(paseoHome, this.serverId, registered, batch,
              () => this.accessService.resolveAccount(account.id, account.permissions), admitReview,
              row => process.send?.({ type: "ak:classified", row }));
          } catch (error) {
            const stage = error instanceof Error ? error.stack?.match(/(?:gateway|adopt|channel|reports)\\.mjs:\\d+:\\d+/)?.[0] : null;
            process.send?.({ type: "ak:failure", id: batch.messageIds[0], stage });
            throw error;
          }
        }
` + send);
const completion = "      },\n      tryRunOutOfBand: (request, onAccepted) =>";
edit(ws, completion, `        if (recipientId === process.env.AK_REVIEW_AGENT) {
          process.send?.({ type: "ak:delivered", id, fingerprint: Boolean(fingerprint) });
        }
` + completion);

const field = "  private readonly clientId: string;";
edit(session, field, field + "\n  private readonly reviewServerId: string | undefined;");
const setup = "    this.clientId = clientId;";
edit(session, setup, setup + "\n    this.reviewServerId = serverId;");
const invoke = "      return this.pluginRuntime\n        .invokePluginRpc(msg.pluginId, msg.method, msg.input, caller)";
edit(session, invoke, `      if (msg.pluginId === "ak-review" && msg.method === "review.ack" && process.env.AK_REVIEW_AGENT) {
        return import("../../adoption/gateway.mjs").then(async ({ checkAcknowledgment }) => {
          const fresh = this.getPluginRpcCaller?.();
          if (!fresh || !this.pluginRuntime) throw new Error("Inactive review session");
          const decision = checkAcknowledgment(this.paseoHome, this.reviewServerId,
            process.env.AK_REVIEW_AGENT, process.env.AK_REVIEW_INSTANCE, fresh, msg.input);
          if (decision !== "apply") {
            return this.replyPluginRpc(msg, { status: decision }, ["workspace.write"]);
          }
          const { output, requiredPermissions } = await this.pluginRuntime.invokePluginRpc(
            msg.pluginId, msg.method, { id: (msg.input as { id: string }).id }, fresh);
          return this.replyPluginRpc(msg, output, requiredPermissions);
        });
      }
` + invoke);
