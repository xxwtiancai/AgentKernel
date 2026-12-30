import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const socket = "src/server/websocket-server.ts";
const gateway = readFileSync(socket, "utf8");
const point = "      dispatch: async (batch) => {";
assert.equal(gateway.split(point).length, 2);
const admission = "          admit: batch.admit,";
assert.equal(gateway.split(admission).length, 2);
writeFileSync(socket, gateway.replace(point, point + `
        let admitReview = batch.admit;
        const registered = process.env.AK_REVIEW_INSTANCES
          ? JSON.parse(process.env.AK_REVIEW_INSTANCES)[batch.recipientId]
          : batch.recipientId === process.env.AK_REVIEW_AGENT ? process.env.AK_REVIEW_INSTANCE : null;
        if (typeof registered === "string" && registered) {
          if (batch.messageIds.some(id => /^ak2-[0-9a-f]{64}$/.test(id))) {
            if (batch.messageIds.length !== 1) throw new Error("Ambiguous review batch");
            const { admitReviewBatch } = await import("../../managed/review/server/review/recover-admission.mjs");
            admitReview = () => {
              const sender = batch.caller.account;
              const live = this.accessService.resolveAccount(sender.id, sender.permissions);
              if (!live || live.service || !live.permissions.includes("workspace.write")) return false;
              return admitReviewBatch(batch, this.pluginRuntime, paseoHome, this.serverId, registered);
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
      if (messageId && /^ak2-[0-9a-f]{64}$/.test(messageId) &&
          (agentId === process.env.AK_REVIEW_AGENT || Object.hasOwn(JSON.parse(process.env.AK_REVIEW_INSTANCES ?? "{}"), agentId))) {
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
      }
` + fingerprint));
