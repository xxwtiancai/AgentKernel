import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openFlows } from "agentkernel-scheduler/sqlite";
import { createTeam, session } from "agentkernel-scheduler/v2";
import { createCliSession } from "agentkernel-scheduler/clients";
import { validateReview } from "./policy.mjs";
import { hash, meter, model } from "./meter.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , dir, root, pi, opencode, sample] = process.argv;
const capacity = randomInt(7, 14);
const occupied = randomInt(1, 4);
assert.ok(["prior", "prior2", "fresh"].includes(sample));
const request = sample === "prior" ? {
  project: "cedar-5915", original: { capacity: 8, occupied: 1 }, current: { capacity: 8, occupied: 2 },
} : sample === "prior2" ? {
  project: "cedar-2119", original: { capacity: 12, occupied: 3 }, current: { capacity: 12, occupied: 6 },
} : {
  project: "cedar-" + randomInt(1000, 10000),
  original: { capacity, occupied }, current: { capacity, occupied: occupied + randomInt(1, 4) },
};
const write = (file, value) => writeFileSync(join(dir, file), JSON.stringify(value) + "\n",
  { mode: 0o600, flag: "wx", flush: true });
const append = (file, value) => appendFileSync(join(dir, file), JSON.stringify(value) + "\n", { flush: true });
const read = file => readFileSync(join(dir, file), "utf8");
write("request.json", request);
const policy = { project: "string", slots: "number" };
const verdict = { decision: "string", maximum: "number" };
const definition = { id: "allocation", version: "1", initial: "draft", states: {
  draft: { id: "draft", worker: "pi", resultFields: policy, on: { ready: { next: "review" } } },
  review: { id: "review", worker: "opencode", resultFields: verdict,
    on: { reject: { next: "repair" }, accept: { terminal: "done" } } },
  repair: { id: "repair", worker: "pi", resultFields: policy, on: { ready: { next: "verify" } } },
  verify: { id: "verify", worker: "opencode", resultFields: verdict,
    on: { accept: { terminal: "done" }, reject: { terminal: "failed" } } },
} };
const open = () => {
  const db = new DatabaseSync(join(root, "flow.sqlite"));
  db.exec("PRAGMA synchronous=FULL");
  return { db, flows: openFlows(db, request.project) };
};
{
  const { db, flows } = open();
  flows.define(definition);
  flows.start({ id: "release", workflow: definition.id, version: definition.version, input: request });
  db.close();
}

function question(stage, state) {
  const { project, original, current } = state.input;
  const resources = stage === "draft" ? original : current;
  const lines = ["Project " + project, "Authoritative resource counters: " + JSON.stringify(resources),
    "Compute the maximum available slots as capacity minus occupied. Use integers."];
  if (stage === "draft" || stage === "repair") {
    if (stage === "repair") {
      const draft = read("draft.json").trimEnd(), rejection = read("review.json").trimEnd();
      assert.deepEqual(JSON.parse(draft), state.outputs.draft.draft);
      assert.deepEqual(JSON.parse(rejection), state.outputs.review.review);
      lines.push("Replace this outdated policy: " + draft,
        "Independent review: " + rejection,
        "Use the latest resource counters above. Apply the reviewer's correction.");
    }
    lines.push("Allocate exactly the available slots.",
      'Return only the JSON object with keys "project" (the project name) and "slots" (integer).');
  } else {
    const prior = stage === "review" ? "draft" : "repair";
    const content = read(prior + ".json").trimEnd();
    assert.deepEqual(JSON.parse(content), state.outputs[prior][prior]);
    lines.push("Proposed policy: " + content,
      "Perform the calculation before choosing the decision. Output maximum first.",
      "Evaluate this rule exactly for the given proposal:",
      "maximum = capacity - occupied",
      'decision = (slots === maximum) ? "accept" : "reject"',
      'Return one JSON object in this key order: "maximum" (integer), "decision" (string).');
  }
  return lines.join("\n");
}

for (let round = 0; round < 4; round++) {
  const { db, flows } = open();
  const state = flows.read("release");
  assert.equal(state.pending.length, 1);
  const step = state.pending[0], stage = step.state;
  const client = definition.states[stage].worker;
  const identity = { principal: client, instance: client + "-process-" + round, generation: 1, authorized: true };
  const ticket = flows.claim(step, identity);
  assert.ok(ticket);
  assert.equal(flows.claim(step, identity), undefined);
  const prompt = question(stage, state);
  const proxy = await meter(join(dir, stage + ".meter.jsonl"), prompt, client);
  const observed = {};
  const cli = createCliSession({
    id: identity.instance, binary: client === "pi" ? pi : opencode, model, client,
    instruction: "You work on capacity planning. Answer with one valid JSON object, no explanations or tools.",
    root, endpoint: proxy.url, timeoutMs: 270000,
    observe(event) {
      Object.assign(observed, event);
      append("lifecycle.jsonl", { stage, ...event });
    }
  });
  const team = createTeam({ scope: request.project + "-" + stage, agents: { [client]: session(cli) } });
  try {
    const job = { to: client, key: ticket.key, input: prompt };
    const work = await team.delegate(job);
    const reply = await work.result();
    const retry = await team.delegate(job);
    assert.equal(retry.id, work.id);
    assert.deepEqual(await retry.result(), reply);
    const evidence = proxy.result();
    assert.equal(reply.text, evidence.text);
    assert.equal(reply.system, evidence.system);
    assert.equal(observed.task, work.id);
    assert.equal(observed.code, 0);
    assert.equal(observed.signal, null);
    const trace = { stage, client, pid: observed.pid, session: hash(reply.session), attempt: observed.attempt,
      grant: observed.permit, ticket: ticket.key, prompt, reply: reply.text, inputTokens: evidence.inputTokens,
      outputTokens: evidence.outputTokens };
    write(stage + ".reply.json", trace);
    const text = reply.text.trim();
    const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu);
    const data = JSON.parse(fenced ? fenced[1] : text);
    const author = client === "pi";
    assert.deepEqual(Object.keys(data).sort(), author ? ["project", "slots"] : ["decision", "maximum"]);
    if (author) {
      assert.equal(data.project, request.project);
      assert.ok(Number.isSafeInteger(data.slots) && data.slots > 0 && data.slots <= request.original.capacity);
    } else {
      assert.ok(["accept", "reject"].includes(data.decision));
      assert.ok(Number.isSafeInteger(data.maximum));
    }
    write(stage + ".json", data);
    const file = author ? stage : stage === "review" ? "draft" : "repair";
    const artifact = hash(read(file + ".json"));
    append("trace.jsonl", { ...trace, artifact });
    if (!author) {
      try {
        validateReview(state.input.current, state.outputs[file][file], data);
      } catch (error) {
        assert.equal(flows.complete(ticket, { ending: { engineResult: "error" } }, identity), "applied");
        assert.equal(flows.read("release").status, "failed");
        throw error;
      }
    }
    const report = { ending: { outcome: author ? "ready" : data.decision }, output: data };
    assert.equal(flows.complete(ticket, report, identity), "applied");
    assert.equal(flows.complete(ticket, report, identity), "duplicate");
  } finally {
    await cli.close();
    team.close();
    await proxy.close();
    db.close();
  }
}
const { db, flows } = open();
const state = flows.read("release");
assert.equal(state.status, "done");
assert.equal(state.outputs.verify.verify.decision, "accept");
assert.deepEqual(state.outputs.repair.repair, JSON.parse(read("repair.json")));
write("final.json", { status: state.status, ...state.outputs.repair.repair, artifact: hash(read("repair.json")) });
db.close();
