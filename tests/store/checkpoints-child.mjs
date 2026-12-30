import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { openCheckpoints } from "agentkernel-scheduler/sqlite";

const [, , mode, path, payload] = process.argv;
const { actor, ticket, plan } = JSON.parse(payload);
const db = new DatabaseSync(path);
db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
const stage = openCheckpoints(db, "editorial").attach(ticket, plan, () => actor);
const insert = db.prepare("INSERT INTO intents VALUES (?,?)");
if (mode === "crash") {
  const [first, second] = stage.read().ready;
  stage.record(first, ({ key }) => {
    insert.run(key, "first");
    return { pages: "A" };
  });
  stage.record(second, ({ key }) => {
    insert.run(key, "interrupted");
    process.kill(process.pid, "SIGKILL");
  });
} else {
  const [request] = stage.read().waiting;
  const start = once(process, "message");
  process.send(request);
  await start;
  const resumed = stage.resume([{ ...request, value: true }]);
  if (resumed === "applied") {
    const [work] = stage.read().ready;
    stage.record(work, ({ key, history }) => {
      insert.run(key, "answered");
      return { approved: history[0].value };
    });
  }
  process.send(resumed);
}
db.close();
