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
              this.accessService.resolveAccount(account.id, account.permissions), admitReview);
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
