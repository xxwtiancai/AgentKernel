import assert from "node:assert/strict";
import { constants, existsSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { openRemoteInbox } from "agentkernel-scheduler/sqlite";
import { serveSshRequest } from "agentkernel-scheduler/ssh";
import { authority, hash, operation, races, scenarios, target } from "./work.mjs";

assert.equal(process.getuid(), 42173);
assert.equal(process.cwd(), "/work");
assert.deepEqual(Object.keys(process.env).sort(), ["HOME", "PATH"]);
assert.equal(process.permission.has("child"), false);
assert.equal(process.permission.has("fs.write", "/app"), false);
assert.equal(process.permission.has("fs.write", "/work/effects.jsonl"), true);
assert.equal(process.permission.has("fs.read", "/private"), false);
assert.throws(() => readFileSync("/private/control"), { code: "ERR_ACCESS_DENIED" });

const data = [];
let size = 0;
for await (const bytes of process.stdin) {
  size += bytes.length;
  assert.ok(size <= 1048576);
  data.push(bytes);
}
const packet = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(data));
const { operation: { task: name }, method } = JSON.parse(packet);
const racing = races.includes(name);
assert.ok(racing || scenarios.includes(name));
// Keep writes on authorized paths. The jail has no procfs for descriptor lookup.
const sync = constants.O_WRONLY | constants.O_CREAT | constants.O_SYNC;
const create = { flag: sync | constants.O_EXCL, mode: 0o600 };
const append = { flag: sync | constants.O_APPEND, mode: 0o600 };
const record = (event, details) => writeFileSync(racing ? "/work/race-effects.jsonl" : "/work/effects.jsonl",
  JSON.stringify({ event, name, pid: process.pid, uid: process.getuid(), ...details }) + "\n", append);
const marker = "/work/" + name + ".committed";
const checked = "/work/" + name + ".checked";
const before = name.startsWith("before-");
const during = name.startsWith("during-");
async function waitFor(path) {
  const stop = Date.now() + 10000;
  while (!existsSync(path)) {
    assert.ok(Date.now() < stop, "SSH interleaving barrier timed out");
    await delay(20);
  }
}
if (during && method === "inspect") await waitFor(marker);
const generation = existsSync(marker) ? 2 : 1;
const auth = authority(operation(name), generation);
const db = new DatabaseSync("/work/receipts.sqlite");
db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
const inbox = openRemoteInbox(db, target, () => auth);
if (before && generation === 1) {
  const accept = inbox.accept;
  inbox.accept = (op, input, expected) => {
    const receipt = accept(op, input, expected);
    assert.equal(receipt.duplicate, false);
    const view = inbox.inspect(op);
    assert.equal(view.observation.remoteTask, receipt.task);
    assert.equal(view.observation.complete, false);
    record("accepted", { task: receipt.task });
    writeFileSync(marker, receipt.task, create);
    process.kill(process.pid, "SIGKILL");
    throw new Error("Expected receiver exit before claim");
  };
}

let activeTask;
async function summarize(input, task, markStarted) {
  assert.equal(hash(input), auth.operation.inputDigest);
  if (during) {
    assert.equal(generation, 1);
    assert.equal(markStarted(), true);
    activeTask = task;
    record("started", { task });
    writeFileSync(marker, task, create);
    await waitFor(checked);
  }
  const orders = new Map();
  const totals = new Map();
  const [header, ...lines] = new TextDecoder().decode(input).trimEnd().split("\n");
  assert.equal(header, "order\taccount\tstatus\tcents");
  for (const line of lines) {
    const [order, , status, amount] = line.split("\t");
    if (orders.has(order)) {
      assert.equal(orders.get(order), line);
      continue;
    }
    orders.set(order, line);
    if (status === "pending") continue;
    const total = totals.get(status) ?? { count: 0, sum: 0 };
    total.count++;
    total.sum += Number(amount);
    totals.set(status, total);
  }
  const output = Buffer.from([...totals.keys()].sort().map(status => {
    const { count, sum } = totals.get(status);
    return [status, count, sum].join("\t") + "\n";
  }).join(""));
  writeFileSync("/work/" + name + ".tsv", output.toString("utf8"), create);
  record("write", { task, digest: hash(output) });
  return output;
}

let reply;
try {
  reply = await serveSshRequest(packet, inbox, auth, summarize);
} catch (error) {
  if (error.code === "stale" && during && generation === 1) {
    assert.throws(() => inbox.inspect(auth.operation), { code: "stale" });
    record("stale", { task: activeTask });
  } else {
    if (error.code !== "denied") throw error;
    record("denied", { generation });
  }
  process.exitCode = 1;
} finally {
  db.close();
}
if (reply) {
  const { observation, digest } = JSON.parse(reply);
  if (racing && observation.kind === "running") {
    assert.equal(observation.complete, during);
    assert.equal(method, "inspect");
    record("observed", { task: observation.remoteTask, generation });
    writeFileSync(checked, observation.remoteTask, create);
  } else {
    assert.equal(observation.kind, "report");
    if (generation === 1) {
      writeFileSync(marker, observation.remoteTask, create);
      record("committed", { task: observation.remoteTask, digest });
      if (name !== "normal") process.kill(process.pid, "SIGKILL");
    }
    record("reply", { task: observation.remoteTask, generation });
  }
  process.stdout.write(reply + "\n");
}
