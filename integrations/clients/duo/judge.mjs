import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const stages = ["draft", "review", "repair", "verify"];
const hash = input => createHash("sha256").update(input).digest("hex");
const digest = value => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const id = value => typeof value === "string" && value.trim().length > 0;

function parse(text) {
  try { return JSON.parse(text); } catch { assert.fail("Invalid JSON evidence"); }
}

function records(file) {
  const text = readFileSync(file, "utf8");
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n").map(parse);
}

function slots({ capacity, occupied }) {
  assert.ok(positive(capacity) && Number.isSafeInteger(occupied) && occupied >= 0 && occupied < capacity);
  return capacity - occupied;
}

function reply(text) {
  const raw = text.trim();
  const body = /^```json\s*\n([\s\S]+)\n```$/iu.exec(raw)?.[1] ?? raw;
  const value = parse(body);
  // Each reply is a flat two-field object. Reject shadowed keys before relying on parsed values.
  const structure = body.replace(/"(?:[^"\\]|\\.)*"/gu, '""');
  assert.equal(structure.split(":").length, 3);
  assert.ok(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 2);
  return value;
}

function measured(dir, row) {
  const evidence = records(join(dir, row.stage + ".meter.jsonl"));
  assert.deepEqual(evidence.map(record => record.event), ["request", "response"]);
  const [sent, received] = evidence;
  assert.ok(digest(sent.request) && digest(received.response) && sent.model === "qwen3:4b-instruct-2507-q4_K_M");
  assert.ok(sent.stream === true && sent.usage === true && sent.matchedModel === true && sent.tools === 0);
  assert.ok(Array.isArray(sent.roles) && sent.roles.length === sent.count && sent.roles.at(-1) === "user" &&
    sent.roles.slice(0, -1).every(role => role === "system" || role === "developer"));
  if (row.client === "pi") assert.ok(digest(sent.system));
  assert.equal(sent.input, hash(row.prompt));
  assert.equal(received.output, hash(row.reply));
  assert.equal(received.inputTokens, row.inputTokens);
  assert.equal(received.outputTokens, row.outputTokens);
  assert.ok(positive(sent.outputLimit) && sent.outputLimit <= 32768);
  assert.ok(positive(row.inputTokens) && positive(row.outputTokens) && row.outputTokens <= sent.outputLimit &&
    row.inputTokens + row.outputTokens <= 32768);
  assert.ok(Number.isSafeInteger(sent.elapsedMs) && sent.elapsedMs >= 0 &&
    Number.isSafeInteger(received.elapsedMs) && received.elapsedMs >= sent.elapsedMs);
  return received;
}

function launches(dir, rows) {
  const events = records(join(dir, "lifecycle.jsonl"));
  assert.equal(events.length, stages.length * 4);
  const tasks = new Set();
  for (const [index, row] of rows.entries()) {
    const group = events.slice(index * 4, index * 4 + 4);
    assert.ok(group.every(event => event.stage === row.stage));
    assert.deepEqual(group.map(event => event.phase), ["version", "launched", "closed", "cli_events"]);
    const [version, start, exit, receipt] = group;
    assert.ok(version.client === row.client && start.pid === row.pid && id(start.task));
    assert.ok(start.attempt === row.attempt && start.permit === row.grant && start.input === hash(row.prompt));
    tasks.add(start.task);
    assert.ok(exit.code === 0 && exit.signal === null && digest(exit.stdoutHash) && digest(exit.stderrHash));
    const terminal = row.client === "pi" ? "agent_settled" : "step_finish";
    assert.ok(Array.isArray(receipt.events) && receipt.events.at(-1) === terminal);
    const saved = parse(readFileSync(join(dir, row.stage + ".reply.json"), "utf8"));
    const { artifact, ...trace } = row;
    assert.ok(isDeepStrictEqual(saved, trace));
  }
  assert.equal(tasks.size, stages.length);
}

export function inspect(dir) {
  const { project, original, current } = parse(readFileSync(join(dir, "request.json"), "utf8"));
  const first = slots(original), maximum = slots(current);
  assert.ok(id(project) && maximum < first);
  const rows = records(join(dir, "trace.jsonl"));
  assert.deepEqual(rows.map(row => row.stage), stages);
  assert.deepEqual(rows.map(row => row.client), ["pi", "opencode", "pi", "opencode"]);
  const files = readdirSync(dir);
  for (const suffix of [".meter.jsonl", ".reply.json"]) {
    assert.deepEqual(files.filter(name => name.endsWith(suffix)).sort(), stages.map(stage => stage + suffix).sort());
  }
  launches(dir, rows);
  for (const key of ["pid", "session", "attempt", "grant", "ticket"]) {
    assert.equal(new Set(rows.map(row => row[key])).size, stages.length, "Reused " + key);
  }

  let inputTokens = 0, outputTokens = 0, meterElapsedMs = 0;
  const responses = new Set();
  for (const row of rows) {
    assert.ok(positive(row.pid) && digest(row.session) && [row.attempt, row.grant, row.ticket].every(id));
    assert.ok(id(row.reply) && id(row.prompt) && row.prompt.includes(project));
    assert.ok(row.prompt.includes(JSON.stringify(row.stage === "draft" ? original : current)));
    const response = measured(dir, row);
    responses.add(response.response);
    inputTokens += response.inputTokens;
    outputTokens += response.outputTokens;
    meterElapsedMs += response.elapsedMs;
  }
  assert.equal(responses.size, stages.length);
  assert.ok(rows.length <= 24 && inputTokens <= 262144 && outputTokens <= 32768 && meterElapsedMs <= 1200000);

  const [draft, review, repair, verify] = rows.map(row => {
    const content = reply(row.reply);
    const file = readFileSync(join(dir, row.stage + ".json"));
    assert.ok(file.equals(Buffer.from(JSON.stringify(content) + "\n")));
    return content;
  });
  assert.ok(draft.project === project && draft.slots === first);
  assert.ok(review.decision === "reject" && review.maximum === maximum);
  assert.ok(repair.project === project && repair.slots === maximum);
  assert.ok(verify.decision === "accept" && verify.maximum === maximum);
  assert.ok(rows[2].prompt.includes(JSON.stringify(draft)) && rows[2].prompt.includes(JSON.stringify(review)));
  for (const [index, policy] of [[0, draft], [2, repair]]) {
    const compact = JSON.stringify(policy);
    const artifact = hash(compact + "\n");
    assert.equal(rows[index].artifact, artifact);
    assert.equal(rows[index + 1].artifact, artifact);
    assert.ok(rows[index + 1].prompt.includes(compact));
  }
  const final = parse(readFileSync(join(dir, "final.json"), "utf8"));
  assert.deepEqual(Object.keys(final).sort(), ["artifact", "project", "slots", "status"]);
  assert.ok(final.status === "done" && final.project === project && final.slots === maximum &&
    final.artifact === rows[3].artifact);
  return { ...final, requests: rows.length, inputTokens, outputTokens, meterElapsedMs };
}
