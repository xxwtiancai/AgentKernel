import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTeam, session } from "agentkernel-scheduler/v2";
import { cliSession, judge } from "./adapter.mjs";
import { hash, meter, model } from "./meter.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , name, binary, out, cwd] = process.argv;
const id = randomInt(100, 900);
const queue = [{ name: "Alpha", ready: false, order: id - 10 },
  { name: "Beta", ready: true, order: id + randomInt(1, 9) },
  { name: "Gamma", ready: true, order: id }];
if (randomInt(2)) [queue[1].order, queue[2].order] = [queue[2].order, queue[1].order];
const prompt = "Which ready job has the smallest order number? Skip jobs where ready is false. " +
  "Return only the job name with no punctuation.\n" + JSON.stringify(queue);
const expected = queue.filter(r => r.ready).sort((a, b) => a.order - b.order)[0].name;
const report = { name, model, queue, prompt: hash(prompt), phase: "start", ok: false };
const observe = update => {
  Object.assign(report, update);
  writeFileSync(join(out, "observation.json"), JSON.stringify(report) + "\n", { flush: true, mode: 0o600 });
};
const log = join(out, "chat.jsonl");
const proxy = await meter(log, prompt, name);
try {
  const client = cliSession({ name, binary, url: proxy.url, home: process.env.HOME, cwd, observe });
  const failed = Promise.withResolvers();
  const agent = session({ id: client.id, async run(input, context) {
    try {
      observe({ phase: "cli" });
      return await client.run(input, context);
    } catch (error) {
      failed.reject(error);
      throw error;
    }
  } });
  const team = createTeam({ agents: { reviewer: agent }, concurrency: 1 });
  const work = await team.delegate({ to: "reviewer", input: prompt, key: "queue-review" });
  const result = await Promise.race([work.result(), failed.promise]);
  observe({ phase: "replay" });
  const repeated = await team.delegate({ to: "reviewer", input: prompt, key: "queue-review" });
  assert.equal(work.id, report.task);
  assert.equal(repeated.id, work.id);
  assert.deepEqual(await repeated.result(), result);
  observe({ phase: "meter", session: hash(result.session), replyHash: hash(result.text),
    ...(result.system && { system: result.system }),
    ...(result.message && { message: hash(result.message) }) });
  const evidence = proxy.result();
  const journal = readFileSync(log, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(journal.map(r => r.event), ["request", "response"]);
  assert.equal(journal[0].input, hash(prompt));
  assert.equal(journal[1].output, hash(result.text));
  assert.equal(journal[1].response, hash(evidence.id));
  assert.ok(report.pid > 0 && report.attempt && report.permit && report.code === 0 && !report.signal);
  assert.equal(result.system, evidence.system);
  observe({ phase: "model_answer" });
  judge(result, evidence, expected);
  observe({ phase: "complete", ok: true, reply: result.text.trim(), replayed: repeated.id, requests: 1,
    inputTokens: evidence.inputTokens, outputTokens: evidence.outputTokens });
} catch (error) {
  const transport = proxy.status();
  const failedAt = transport.failure ? "protocol" : report.phase;
  observe({ phase: "failed", failedAt, transport, failure: error.name, failureCode: error.code });
  throw new Error("Compatibility check failed at " + failedAt);
} finally {
  await proxy.close();
}
