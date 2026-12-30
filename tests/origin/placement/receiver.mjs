import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , dir, instance] = process.argv;
let job;
const server = createServer(async (request, response) => {
  const chunks = [];
  for await (const part of request) chunks.push(part);
  const { key, input } = JSON.parse(Buffer.concat(chunks).toString());
  const finish = result => response.end(JSON.stringify(result));
  if (request.url === "/start") {
    if (job) return finish({ duplicate: true });
    const operation = JSON.parse(key);
    assert.equal(operation.target.instance, instance);
    assert.equal(createHash("sha256").update(input).digest("hex"), operation.inputDigest);
    job = { key, target: operation.target, remoteTask: randomUUID(), input };
    appendFileSync(join(dir, "starts"), JSON.stringify({ instance, pid: process.pid, task: job.remoteTask }) + "\n",
      { flush: true });
    response.destroy();
    return;
  }
  if (!job || job.key !== key) return finish({ kind: "missing" });
  const { remoteTask, target } = job;
  if (request.url === "/finish") {
    const result = JSON.parse(job.input).sort((a, b) => a - b);
    writeFileSync(join(dir, "result"), JSON.stringify(result), { flag: "wx", flush: true });
    job.finished = true;
  }
  finish(job.finished
    ? { key, target, remoteTask, kind: "report", dispatch: { status: "completed", workerState: "succeeded", taskSettledHere: 0 } }
    : { key, target, remoteTask, kind: "running" });
});
server.listen(0, "127.0.0.1", () => process.send({ port: server.address().port, instance }));
process.once("disconnect", () => server.close());
