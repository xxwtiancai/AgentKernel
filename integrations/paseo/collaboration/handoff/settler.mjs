import assert from "node:assert/strict";
import { once } from "node:events";
import { openNative } from "./native.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [{ file, scope, account, messageId }] = await once(process, "message");
const ledger = openNative(file, scope);
const status = ledger.collect(account, messageId);
const committed = ledger.inspect(account, messageId);
assert.equal(committed.status, "pending");
process.once("message", signal => {
  assert.equal(signal, "close");
  ledger.close();
  process.disconnect();
});
process.send({ status, task: committed.task, pid: process.pid });
