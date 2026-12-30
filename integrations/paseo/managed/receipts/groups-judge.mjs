import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const ids = ["first", "ak2-short", "ak2-" + "a".repeat(64), "ak2-" + "b".repeat(64),
  "ordinary", "ak2-" + "C".repeat(64)];
const texts = ["Hello", "Hello", "Review", "Review", "Review", "Continue"];
const authors = ["editor", "peer", "editor", "peer", "peer", "editor"];
const digest = text => createHash("sha256").update(text).digest("hex");

function expected(recipientId, indexes) {
  const batch = indexes.map(i => ids[i]);
  const owners = indexes.map(i => authors[i]);
  const accountId = new Set(owners).size === 1 ? owners[0] : "system";
  const text = indexes.length === 1 ? texts[indexes[0]] : indexes.map(i =>
    texts[i] + '\n\n<paseo-message kind="user-message" message-id="' + ids[i] +
    '" length="' + texts[i].length + '"/>').join("\n\n");
  return { recipientId, messageIds: batch, accountId, authors: owners, text, digest: digest(text),
    permissions: ["workspace.read", "workspace.write", ...(accountId === "editor" ? ["automation.manage"] : [])] };
}

const all = [0, 1, 2, 3, 4, 5];
const native = [expected("review", all), expected("other", all)];
const separated = [[0, 1], [2], [3], [4, 5]].map(group => expected("review", group));
separated.push(expected("other", all));
function verify(rows, reference) {
  assert.equal(new Set(rows.map(item => item.callId)).size, rows.length);
  for (const item of rows) assert.ok(item.callId);
  assert.deepEqual(rows.map(({ callId, ...row }) => row), reference);
}

const files = process.argv.slice(2);
if (!files.length) {
  const sample = separated.map((row, i) => ({ ...row, callId: String(i) }));
  verify(sample, separated);
  const corruptions = [
    rows => rows.pop(), rows => rows.reverse(), rows => rows[1].messageIds.push("extra"),
    rows => rows[0].permissions.push("automation.manage"), rows => rows[1].permissions.pop(),
    rows => { rows[2].accountId = "editor"; }, rows => rows[0].authors.reverse(),
    rows => { rows[1].callId = rows[2].callId; }, rows => { rows[3].text = "rewritten"; },
    rows => { rows[4].digest = rows[0].digest; },
  ];
  for (const corrupt of corruptions) {
    const rows = structuredClone(sample);
    corrupt(rows);
    assert.throws(() => verify(rows, separated), assert.AssertionError);
  }
  assert.throws(() => verify(sample, native), assert.AssertionError);
  console.log(JSON.stringify({ rejected: corruptions.length + 1 }));
} else {
  assert.ok(files.length <= 2);
  const read = path => readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const before = read(files[0]);
  verify(before, native);
  const after = files[1] && read(files[1]);
  if (after) {
    verify(after, separated);
    assert.deepEqual(after.flatMap(row => row.messageIds), before.flatMap(row => row.messageIds));
  }
  console.log(JSON.stringify({ native: before.length, patched: after?.length }));
}
