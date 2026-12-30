import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTeam, session } from "agentkernel-scheduler/v2";
import { digest, backend, alias } from "./gateway.mjs";
import { geminiClient } from "./client.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , binary, out, cwd] = process.argv;
const order = randomInt(100, 700);
const jobs = [{ job: "Oak", ready: false, order: order - 10 }, { job: "Lake", ready: true, order },
  { job: "Hill", ready: true, order: order + randomInt(1, 9) }];
if (randomInt(2)) [jobs[1].order, jobs[2].order] = [jobs[2].order, jobs[1].order];
const prompt = "Choose the ready job with the smallest order number. Skip every job whose ready flag is false. " +
  "Reply with just the job name, no punctuation.\n" + JSON.stringify(jobs);
const expected = jobs.filter(j => j.ready).sort((a, b) => a.order - b.order)[0].job;
const report = { cli: "gemini", alias, backend, prompt, ok: false };
const observe = update => {
  Object.assign(report, update);
  writeFileSync(join(out, "observation.json"), JSON.stringify(report) + "\n", { flush: true, mode: 0o600 });
};
const log = join(out, "gateway.jsonl");
const client = geminiClient({ home: process.env.HOME, binary, cwd, log, observe });
const failed = Promise.withResolvers();
const reviewer = session({ id: client.id, async run(input, context) {
  try { return await client.run(input, context); }
  catch (error) {
    failed.reject(error);
    throw error;
  }
} });
const team = createTeam({ agents: { reviewer }, concurrency: 1 });
const work = { to: "reviewer", key: "rank-jobs", input: prompt };
try {
  const handle = await team.delegate(work);
  const result = await Promise.race([handle.result(), failed.promise]);
  const repeated = await team.delegate(work);
  assert.equal(handle.id, report.task);
  assert.equal(repeated.id, handle.id);
  assert.deepEqual(await repeated.result(), result);
  observe({ ...result, replayed: repeated.id, phase: "verify" });
  assert.ok(report.pid > 0 && report.attempt && report.permit && report.code === 0 && !report.term);
  const rows = readFileSync(log, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => row.event), ["incoming", "request", "response"]);
  const [, sent, received] = rows;
  assert.equal(sent.model, backend);
  assert.equal(sent.input, digest(prompt));
  assert.equal(sent.messages.at(-1), report.input);
  assert.equal(received.output, digest(result.text));
  assert.equal(received.inputTokens, result.inputTokens);
  assert.equal(received.outputTokens, result.outputTokens);
  assert.equal(result.text.trim(), expected);
  observe({ requests: 1, ok: true, phase: "complete" });
} catch (error) {
  observe({ phase: "failed", error: error.code ?? error.name });
  throw error;
}
