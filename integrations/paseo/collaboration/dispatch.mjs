import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { openChannel, reviewFacts } from "./managed/review/server/review/channel.mjs";
import { bindReceipts } from "./managed/review/server/receipts/bridge.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const host = "@host";

// Only single-input turns reach this adapter. Both protocol witnesses and
// the endpoint's independent digest must be verified before settlement.
export function openDispatch({ home, scope, devices, user, owner, records, legacy }) {
  const directory = legacy?.directory ?? join(home, "plugin-data", "ak-review");
  const channel = openChannel(directory, scope);
  const { store, reports } = channel;
  const facts = (actor, agent) => reviewFacts(actor, agent, devices[agent]);
  const apply = (actor, agent, id, fact) =>
    store.apply({ schema: 2, scope, actor, id, fact }, facts(actor, agent));
  async function verifyOwner() {
    if (legacy) return legacy.verifyOwner();
    const account = (await user.getAccessStatus()).currentAccount;
    assert.ok(!account.service && account.id === owner && account.permissions.includes("workspace.write"));
  }
  return {
    close: channel.close,
    async issue(task, agent, body, bytes, after = []) {
      await verifyOwner();
      assert.equal(apply(owner, agent, "submit-" + task, {
        kind: "submit", task, lane: task, to: agent, input: body, after,
      }).outcome, "applied");
      const selected = apply(host, agent, "dispatch-" + task, { kind: "tick" });
      assert.equal(selected.actions.length, 1);
      const [action] = selected.actions;
      assert.equal(action.intent.kind, "start");
      assert.equal(action.intent.task, task);
      assert.equal(action.intent.target, agent);
      const { messageId } = channel.prepare(action.id, owner, bytes);
      const path = join(directory, messageId);
      writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
      const receipt = legacy ? await legacy.submit(action.id) :
        await user.invokePluginRpc("ak-review", "review.control", { op: "dispatch", action: action.id });
      assert.deepEqual(receipt, { message: messageId, status: "submitted" });
      const { attempt, grant } = action.intent;
      const execution = { task, agent, messageId, body, path, attempt, grant, action: action.id };
      return execution;
    },
    async settle(execution, identity, output, sender) {
      await verifyOwner();
      const { task, agent, messageId, body, path, attempt, grant, action } = execution;
      assert.deepEqual(sender.ids, [messageId]);
      assert.equal(sender.owner, owner);
      assert.equal(sender.agent, agent);
      assert.equal(sender.body, body);
      assert.equal(identity.input, hash(body));
      assert.equal(identity.output, hash(output));
      assert.equal(identity.message, hash(messageId));
      const state = store.read();
      assert.equal(state.graph.pending.find(item => item.id === action)?.state, "inflight");
      const authority = facts(host, agent);
      const proof = { account: owner, epoch: authority.generation, agent, instance: devices[agent],
        callId: JSON.stringify([agent, identity.pid, identity.session, identity.turn, identity.item]),
        artifact: readFileSync(path) };
      await bindReceipts(store, () => authority).delivered({ id: messageId, recipientId: agent },
        () => reports.accept({ ...proof, messageId }, authority));
      const payload = { attempt, grant, outcome: "succeeded", result: output };
      const result = reports.report(proof, payload, facts(agent, agent));
      assert.equal(result.outcome, "applied");
      assert.equal(reports.report(proof, payload, facts(agent, agent)).outcome, "duplicate");
      assert.equal(apply(host, agent, "release-" + task, { kind: "release", grant }).outcome, "applied");
      const messages = store.read().graph.mail.filter(m => m.kind === "result" && m.task === task);
      assert.equal(messages.length, 1);
      assert.equal(messages[0].to, owner);
      assert.equal(hash(messages[0].body), identity.output);
      records.push({ task, id: hash(messageId), attempt: hash(attempt), grant: hash(grant),
        invocation: hash(proof.callId), output: identity.output, artifact: hash(proof.artifact) });
    },
  };
}
