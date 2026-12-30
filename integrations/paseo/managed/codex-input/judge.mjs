import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function verify(row, forwarded) {
  assert.equal(row.denied, 1);
  const { messageId, agentId, batch, wire, reply, input, terminal } = row;
  assert.match(messageId, /^ak2-[0-9a-f]{64}$/);
  assert.equal(row.receipt, messageId);
  assert.deepEqual(batch, [{ agent: agentId, ids: [messageId] }]);
  assert.equal(wire.length, 1);
  assert.equal(reply.length, 1);
  assert.equal(input.length, 1);
  const [start] = wire;
  const [ack] = reply;
  const [item] = input;
  assert.ok(Number.isInteger(start.pid) && start.pid > 0);
  assert.ok(Number.isInteger(start.rpc));
  assert.equal(start.agent, agentId);
  assert.ok(start.thread && ack.turn && item.id);
  assert.equal(start.client, forwarded ? messageId : null);
  assert.equal(ack.rpc, start.rpc);
  assert.equal(ack.pid, start.pid);
  assert.equal(ack.error, false);
  assert.deepEqual(item, { pid: start.pid, id: item.id, thread: start.thread,
    turn: ack.turn, client: forwarded ? messageId : null });
  assert.equal(terminal.length, 1);
  assert.equal(terminal[0].pid, start.pid);
  assert.equal(terminal[0].thread, start.thread);
  assert.equal(terminal[0].turn, ack.turn);
  assert.equal(terminal[0].status, "failed");
}

const paths = process.argv.slice(2);
if (paths.length === 0) {
  const key = "ak2-" + "a".repeat(64);
  const expected = {
    agentId: "A", messageId: key, receipt: key, denied: 1,
    batch: [{ agent: "A", ids: [key] }],
    wire: [{ pid: 1, agent: "A", rpc: 1, thread: "T", client: key }],
    reply: [{ pid: 1, rpc: 1, turn: "U", error: false }],
    input: [{ pid: 1, thread: "T", turn: "U", id: "I", client: key }],
    terminal: [{ pid: 1, thread: "T", turn: "U", status: "failed" }],
  };
  verify(expected, true);
  const faults = [
    r => { r.denied = 0; },
    r => r.batch[0].ids.push("other"),
    r => { r.receipt = "other"; },
    r => { r.wire[0].client = null; },
    r => { r.reply[0].rpc++; },
    r => { r.reply[0].error = true; },
    r => { r.input[0].turn = "other"; },
    r => { r.input[0].thread = "other"; },
    r => { r.input[0].pid++; },
    r => { r.input[0].client = null; },
    r => { r.input[0].client = "other"; },
    r => r.input.pop(),
    r => r.input.push(r.input[0]),
    r => r.terminal.pop(),
    r => { r.terminal[0].status = "completed"; },
  ];
  for (const mutate of faults) {
    const invalid = structuredClone(expected);
    mutate(invalid);
    assert.throws(() => verify(invalid, true), assert.AssertionError);
  }
  console.log(JSON.stringify({ positive: true, rejected: faults.length }));
} else {
  const [native, patched] = paths.map(file => JSON.parse(readFileSync(file, "utf8")));
  verify(native, false);
  if (patched) {
    verify(patched, true);
    assert.equal(native.messageId, patched.messageId);
    assert.equal(native.agentId, patched.agentId);
  }
  console.log(JSON.stringify({ native: true, forwarded: Boolean(patched),
    scope: "single turn input identity only", provider: "failed offline", toolCallVerified: false }));
}
