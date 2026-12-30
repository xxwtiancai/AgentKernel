import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createBoardHandler } from "agentkernel-scheduler/board-http";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , file, mode, position] = process.argv;
const db = new DatabaseSync(file);
db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
const access = db.prepare("SELECT actor FROM accounts WHERE credential=? AND enabled=1");
const start = db.prepare("INSERT INTO jobs VALUES(?, ?, ?)");
const publish = db.prepare("INSERT INTO publications VALUES(?, ?, ?, ?, ?, ?)");
const handle = createBoardHandler(db, {
  source: "source-1", scope: "work",
  ...(position && { authority: () => JSON.parse(readFileSync(position, "utf8")) }),
  authorize({ authorization }) {
    assert.equal(db.isTransaction, true);
    const row = access.get(authorization);
    return row && JSON.parse(row.actor);
  },
  onClaim(run, flow) {
    assert.equal(db.isTransaction, true);
    assert.equal(run.id, flow.id);
    start.run(run.id, run.item, JSON.stringify(flow.input));
    if (mode === "revoke") db.exec("UPDATE accounts SET enabled=0");
    return !db.prepare("SELECT 1 FROM blocked WHERE item=?").get(run.item);
  },
  onPublish(write) {
    assert.equal(db.isTransaction, true);
    publish.run(write.id, write.item, write.run, write.revision, write.head, write.kind);
    if (mode === "revoke") db.exec("UPDATE accounts SET enabled=0");
    if (mode === "rotate") db.exec("UPDATE accounts SET actor=json_set(actor, '$.generation', 2)");
    return !db.prepare("SELECT 1 FROM blocked WHERE item=?").get(write.item);
  },
});

const server = createServer(async (req, res) => {
  const request = new Request("http://127.0.0.1" + req.url, {
    method: req.method, headers: req.headers, body: req, duplex: "half",
  });
  const response = await handle(request);
  assert.equal(db.isTransaction, false);
  if (mode === "interrupt" && response.ok && req.url === "/v1/board/publish") {
    process.kill(process.pid, "SIGKILL");
    return;
  }
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
process.once("message", () => {
  server.close(() => {
    db.close();
    process.disconnect();
  });
  server.closeAllConnections();
});
process.send(server.address().port);
