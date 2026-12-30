import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { openCallbackReceiver } from "agentkernel-scheduler/callback";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [{ path, journal, token, port, binding, ref, loseAck, crossed }] = await once(process, "message");
const db = new DatabaseSync(path);
db.exec("PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS postings(id TEXT, amount INTEGER) STRICT");
const post = db.prepare("INSERT INTO postings VALUES (?,?)");
const server = createServer(async (request, response) => {
  try {
    assert.equal(request.url, "/credit");
    assert.equal(request.method, "POST");
    assert.equal(request.headers.authorization, "Bearer " + token);
    const chunks = [];
    for await (const part of request) chunks.push(part);
    const frame = JSON.parse(Buffer.concat(chunks));
    const action = frame.kind;
    const actor = { ...target, authorized: true, action, ref };
    const receipt = receiver.handle(frame, actor);
    appendFileSync(journal, JSON.stringify({ action, ack: receipt.kind, ref: frame.ref }) + "\n", { flush: true });
    if (loseAck && action === "deliver") {
      process.send({ committed: true, pid: process.pid });
      return;
    }
    const reply = crossed && action === "deliver" ? { ...receipt, executionId: "another" } : receipt;
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply));
  } catch (error) {
    response.writeHead(409).end();
    process.send({ failure: error.code ?? error.name });
  }
});
server.listen(port, "127.0.0.1");
await once(server, "listening");
const target = { ...binding, endpoint: "http://127.0.0.1:" + server.address().port + "/credit" };
const receiver = openCallbackReceiver(db, target, message => {
  const { units, price } = message.payload;
  assert.ok(Number.isSafeInteger(units) && Number.isSafeInteger(price));
  const amount = units * price;
  post.run(message.requestId, amount);
  return { amount, currency: "points" };
});
process.send({ endpoint: target.endpoint });
process.on("disconnect", () => process.exit(0));
