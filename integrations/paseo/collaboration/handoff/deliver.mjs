import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const digest = value => createHash("sha256").update(value).digest("hex");

export async function finishPair({ row, out, ledger, tickets, user, peer, reconnect, save, bounded, log, file: database }) {
  const managed = row.arm === "managed";
  let native;
  const [first, second] = tickets;
  const file = join(out, "inbox.jsonl");
  const rpc = (client, name, input) => bounded(
    client.invokePluginRpc("ak-review", "review." + name, input), input.op ?? name);

  async function account(client, expected) {
    const { currentAccount: live } = await bounded(client.getAccessStatus(), "recipient-account");
    assert.ok(live.service === false && live.permissions.includes("workspace.write"));
    assert.ok(typeof live.id === "string" && live.id.trim() && live.id !== "@host");
    if (expected) assert.equal(digest(live.id), expected);
    return live;
  }

  async function inspect(client, owner, ticket, epoch, status) {
    const result = ledger.inspect(await account(client, owner), ticket.messageId);
    assert.equal(result.task, ticket.task);
    assert.equal(digest(result.owner), owner);
    assert.equal(result.epoch, epoch);
    assert.equal(result.artifact, digest(ticket.artifact));
    assert.equal(result.status, status);
    if (status === "captured") {
      assert.equal(result.result, undefined);
      assert.equal(result.notification, undefined);
      return;
    }
    assert.ok(typeof result.result === "string" && result.result.trim());
    assert.match(result.notification, managed ? /^ak2-[0-9a-f]{64}$/ : /^a1-[0-9a-f]{64}$/);
    return { task: result.task, owner, epoch, artifact: result.artifact,
      output: digest(result.result), notification: digest(result.notification) };
  }

  async function collect(client, owner, ticket) {
    const actor = await account(client, owner);
    if (!managed) return ledger.collect(actor, ticket.messageId);
    const receipt = await rpc(client, "control", { op: "collect", message: ticket.messageId });
    assert.equal(receipt.message, ticket.messageId);
    return receipt.status;
  }

  async function settle(client, owner, ticket, epoch) {
    if (!managed && epoch === 1) {
      const actor = await account(client, owner);
      const child = fork(new URL("./settler.mjs", import.meta.url), [], { execArgv: [] });
      const exit = once(child, "exit");
      native = { child, exit };
      const received = once(child, "message");
      child.send({ file: database, scope: row.scope, account: actor, messageId: ticket.messageId });
      const [proof] = await bounded(Promise.race([received, exit]), "native-commit");
      assert.deepEqual(proof, { status: "applied", task: ticket.task, pid: child.pid });
    } else assert.equal(await collect(client, owner, ticket), "applied");
    const result = await inspect(client, owner, ticket, epoch, "pending");
    if (managed) assert.equal(ledger.release(await account(client, owner), ticket.messageId), "applied");
    row.settlements.push(result);
    log("settled", { task: ticket.task, notification: result.notification });
    save();
  }

  async function replay(client, ticket, result) {
    assert.equal(await collect(client, result.owner, ticket), "duplicate");
    assert.deepEqual(await inspect(client, result.owner, ticket, result.epoch, "pending"), result);
    if (managed) assert.equal(ledger.release(await account(client, result.owner), ticket.messageId), "duplicate");
    row.duplicates++;
    save();
  }

  async function next(client, owner) {
    const actor = await account(client, owner);
    return managed ? (await rpc(client, "next", {})).item : ledger.next(actor);
  }

  async function ack(client, owner, id) {
    const actor = await account(client, owner);
    return managed ? (await rpc(client, "ack", { id })).status : ledger.ack(actor, id);
  }

  async function deliver(client, ticket, result) {
    const { owner, epoch, task, notification, output } = result;
    assert.deepEqual(await inspect(client, owner, ticket, epoch, "pending"), result);
    const item = await next(client, owner);
    assert.ok(item && item.task === task);
    const receipt = { task: item.task, id: digest(item.id), output: digest(item.body),
      recipient: digest((await account(client, owner)).id) };
    assert.deepEqual(receipt, { task, id: notification, output, recipient: owner });
    assert.deepEqual(await inspect(client, owner, ticket, epoch, "claimed"), result);
    appendFileSync(file, JSON.stringify(receipt) + "\n", {
      flag: row.acknowledged.length ? "a" : "wx", mode: 0o600, flush: true,
    });
    log("inbox", { task, notification });
    assert.equal(await ack(client, owner, item.id), "applied");
    assert.equal(await ack(client, owner, item.id), "duplicate");
    assert.equal(await next(client, owner), null);
    assert.deepEqual(await inspect(client, owner, ticket, epoch, "accepted"), result);
    row.acknowledged.push(task);
    save();
  }

  try {
    assert.ok(managed || row.arm === "native");
    assert.equal(typeof row.fault, "boolean");
    assert.equal(tickets.length, 2);
    const original = digest((await account(user)).id);
    const successor = digest((await account(peer)).id);
    assert.notEqual(original, successor);
    assert.notEqual(first.task, second.task);
    assert.notEqual(first.messageId, second.messageId);
    assert.notEqual(digest(first.artifact), digest(second.artifact));
    row.settlements = [];
    row.duplicates = 0;
    row.acknowledged = [];
    await inspect(user, original, first, 0, "captured");
    await inspect(user, original, second, 0, "captured");
    await settle(user, original, second, 0);
    await replay(user, second, row.settlements[0]);
    await inspect(user, original, first, 0, "captured");
    const actor = await account(user, original);
    if (managed) {
      const moved = await rpc(user, "control", { op: "handoff", task: first.task, epoch: 0 });
      assert.deepEqual(moved, { message: first.task, status: "applied" });
    } else assert.equal(ledger.handoff(actor, first.task, 0), "applied");
    await inspect(peer, successor, first, 1, "captured");
    await assert.rejects(collect(user, original, first), managed ? /Unavailable review/ : { code: "REVIEW_REFUSED" });
    const stale = await account(user, original);
    assert.throws(() => ledger.inspect(stale, first.messageId), { code: "REVIEW_REFUSED" });
    row.staleRefused = true;
    await settle(peer, successor, first, 1);
    const [two, one] = row.settlements;
    assert.notEqual(two.notification, one.notification);
    if (row.fault) {
      ledger.close();
      ledger = undefined;
      ({ user, peer, ledger } = await reconnect(native));
    } else if (native) {
      native.child.send("close");
      assert.deepEqual(await bounded(native.exit, "close-writer"), [0, null]);
    }
    await account(user, original);
    await replay(peer, first, one);
    await deliver(user, second, two);
    await deliver(peer, first, one);
    assert.equal(await next(user, original), null);
    const receipts = readFileSync(file, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(receipts, row.settlements.map(({ task, notification, output, owner }) =>
      ({ task, id: notification, output, recipient: owner })));
  } finally {
    if (native && native.child.exitCode === null && !native.child.signalCode) native.child.kill("SIGKILL");
    ledger?.close();
  }
}
