import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startMessages } from "../messages.mjs";
import { verifyClaude } from "../claude/receipt.mjs";
import { requests, grade } from "./tasks.mjs";
import { openNative } from "./native.mjs";
import { openManaged } from "./managed.mjs";
import { finishPair } from "./deliver.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");

export async function runPair({ row, home, out, source, user, peer, claude, instance, frames, raw,
  usage, reviewed, bounded, save, monitor, restart, log }) {
  const managed = row.arm === "managed";
  const open = () => managed ? openManaged(join(home, "plugin-data", "ak-review"), row.scope)
    : openNative(join(home, "native.sqlite"), row.scope);
  const ledger = open();
  const account = async (device, expected) => {
    const { currentAccount: actor } = await bounded(device.getAccessStatus(), "principal");
    assert.equal(actor.service, false);
    assert.deepEqual([...actor.permissions].sort(), ["workspace.read", "workspace.write"]);
    if (expected) assert.equal(hash(actor.id), expected);
    return actor;
  };
  const owner = await account(user, row.operator);
  const successor = await account(peer);
  row.peer = hash(successor.id);
  assert.notEqual(row.peer, row.operator);
  const [one, note, two] = requests(source, row.proposal);
  const declarations = [one, two].map((item, i) => ({ ...item, agent: claude, instance,
    ...(i === 0 && { successor: successor.id }), ...(!managed && { messageId: "a1-" + hash(randomUUID()) }) }));
  const result = ledger.register(owner, declarations);
  if (!managed) assert.equal(result, "applied");
  const tickets = managed ? result : declarations;
  const order = [tickets[0], { ...note, messageId: randomUUID() }, tickets[1]];
  const inputs = order.map(entry => hash(entry.body));
  const { envelope } = JSON.parse(readFileSync(join(out, "routes.json"), "utf8"));
  const remaining = { requests: 24 - usage.requests, inputTokens: 262144 - usage.inputTokens,
    outputTokens: 32768 - usage.outputTokens };
  row.turns = [];
  async function submit(ticket) {
    const chat = ticket.task === "chat";
    const device = chat ? peer : user;
    const actor = await account(device, chat ? row.peer : row.operator);
    if (!chat) assert.equal(ledger.claim(actor, ticket), "applied");
    if (managed && !chat) {
      const receipt = await bounded(device.invokePluginRpc("ak-review", "review.control",
        { op: "dispatch", action: ticket.action }), "queue-" + ticket.task);
      assert.deepEqual(receipt, { message: ticket.messageId, status: "submitted" });
    } else {
      const receipt = await bounded(device.sendMessage(claude, ticket.body,
        { messageId: ticket.messageId, activeTurnBehavior: "queue" }), "queue-" + ticket.task);
      assert.equal(receipt.messageId, ticket.messageId);
    }
  }
  const failure = Promise.withResolvers();
  const tracker = await startMessages(out, remaining, { envelope, inputs }, async () => {
    try {
      log("t1-request", { input: inputs[0] });
      for (const ticket of order.slice(1)) {
        await submit(ticket);
        log(ticket.task === "chat" ? "chat-queued" : "t2-queued", { message: hash(ticket.messageId) });
      }
      for (const ticket of tickets) {
        assert.equal(ledger.inspect(owner, ticket.messageId).status, "inflight");
        assert.equal(ledger.claim(owner, ticket), "duplicate");
      }
      assert.equal(frames.some(frame => frame.step === "result"), false);
      row.overlap = true;
      save();
    } catch (error) {
      failure.resolve(error);
      throw error;
    }
  });
  monitor(tracker);
  try {
    await submit(tickets[0]);
    const error = await bounded(Promise.race([reviewed.promise, failure.promise]), "three-turns", 720000);
    if (error) throw error;
  } finally {
    await tracker.close();
    save();
  }
  const audit = tracker.summary();
  assert.ok(audit.ok && audit.requests === 3 && row.overlap && !row.violation);
  const senders = raw.filter(m => m.type === "ak:sender" && m.agent === claude);
  const batches = raw.filter(m => m.type === "ak:batch" && m.value.agent === claude);
  assert.equal(senders.length, 3);
  assert.equal(batches.length, 3);
  let from = 0, previous;
  for (const [i, ticket] of order.entries()) {
    const call = audit.calls[i];
    const at = frames.findIndex((f, index) => index >= from && f.step === "result");
    assert.ok(at >= from);
    const turn = frames.slice(from, at + 1);
    from = at + 1;
    const sender = senders[i];
    assert.equal(sender.owner, i === 1 ? successor.id : owner.id);
    assert.deepEqual(sender.ids, [ticket.messageId]);
    assert.deepEqual(batches[i].value.ids, sender.ids);
    assert.equal(sender.body, ticket.body);
    const proof = verifyClaude(turn, { agent: claude, client: ticket.messageId, input: inputs[i],
      output: call.outputHash, previous });
    previous = proof;
    const reply = turn.at(-1).text;
    assert.equal(hash(reply), call.outputHash);
    assert.equal(hash(proof.assistant), call.messageHash);
    const observed = { task: ticket.task, owner: hash(sender.owner), reply, message: hash(ticket.messageId),
      pid: proof.pid, session: hash(proof.session), turn: hash(proof.turn), item: hash(proof.uuid),
      input: inputs[i], output: call.outputHash, assistant: call.messageHash };
    if (i !== 1) {
      observed.artifact = hash(ticket.artifact);
      assert.equal(ledger.capture(ticket, observed, reply, sender), "applied");
      assert.equal(ledger.capture(ticket, observed, reply, sender), "duplicate");
      log("captured", { task: ticket.task, output: observed.output });
    }
    row.turns.push(observed);
    save();
  }
  assert.equal(from, frames.length);
  row.phase = "review-grades";
  save();
  grade(source, row.proposal, row.turns);
  const reconnect = async native => {
    const devices = await restart(native);
    const ledger = open();
    log("reopen", { daemon: row.interruption.after });
    return { ...devices, ledger };
  };
  await finishPair({ row, out, ledger, tickets, user, peer, reconnect, save, bounded, log,
    file: join(home, "native.sqlite") });
}
