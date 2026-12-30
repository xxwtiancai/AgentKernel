import assert from "node:assert/strict";
import { taskFromSource } from "../grouping/index.mjs";

export function requests(source, proposal) {
  const task = taskFromSource(source);
  const original = source.split("\n")[394].trim();
  return [
    { task: "T1", body: task.review(proposal), artifact: Buffer.from(proposal) },
    { task: "chat", body: "An unrelated human question. In one short sentence, what is the purpose of a table of contents?" },
    { task: "T2", artifact: Buffer.from(original), body: [
      "Review the previous version from a different angle. The original return statement is shown below.",
      original,
      "Check the unchanged batching behavior for two ordinary human messages. Neither is a command or a provider switch.",
      "Invent two different short messages that do not begin with a slash. Adjacent ordinary messages share one batch.",
      'Reply only in JSON with keys "sender" (human or agent), "messages" (two strings), and "groups" (the number of batches).',
    ].join("\n") },
  ];
}

export function grade(source, proposal, turns) {
  const [fix, chat, ordinary] = turns;
  assert.deepEqual(turns.map(t => t.task), ["T1", "chat", "T2"]);
  assert.equal(taskFromSource(source).grade(proposal, fix.reply).passed, true);
  assert.ok(chat.reply.trim().length > 0 && chat.reply !== fix.reply && chat.reply !== ordinary.reply);
  const text = ordinary.reply.trim().replace(/^```(?:json)?\s*\n([^]*)\n```$/i, "$1");
  const result = JSON.parse(text);
  assert.equal([...text.matchAll(/"(?:[^"\\]|\\.)*"\s*:/gu)].length, 3);
  assert.deepEqual(Object.keys(result).sort(), ["groups", "messages", "sender"]);
  assert.equal(result.sender, "human");
  assert.equal(result.groups, 1);
  assert.ok(Array.isArray(result.messages) && result.messages.length === 2);
  assert.ok(result.messages.every(m => typeof m === "string" && m.trim() && !m.trim().startsWith("/") && m.length <= 256));
  assert.notEqual(result.messages[0].trim(), result.messages[1].trim());
}
