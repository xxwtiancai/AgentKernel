import assert from "node:assert/strict";
import { once } from "node:events";
import { createPoolStore } from "./packages/web/server/lib/pools/store.ts";
import { claim, create } from "./packages/web/server/lib/pools/queue.ts";
import { createWorkerAccess } from "./packages/web/server/lib/pools/worker-access.ts";
import { poolStatus } from "./packages/web/server/lib/pools/status.ts";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [, , mode, directory] = process.argv;
const store = createPoolStore(directory);
if (mode === "start") {
  const pool = create("lead", directory, {
    goal: "Record the two approved invoice amounts", approvedModels: ["local/unused"], limit: 2,
    tasks: [
      { key: "api", brief: "Send the invoices", worker: "backend" },
      { key: "ui", brief: "Record invoice items", worker: "frontend" },
    ],
  });
  for (const key of ["api", "ui"]) {
    const task = claim(pool, new Map());
    assert.equal(task.key, key);
    task.attempt.sessionId = "session_" + key;
    task.attempt.admitted = true;
  }
  store.transaction(save => save(pool));
}
const [initial] = store.active();
const pool = initial.poolId;
const read = () => store.get(pool);
const pending = () => read().messages.map(m => m.pending);
const publish = event => process.send({ ...event, pid: process.pid, pool, pending: pending() });
const settled = Promise.withResolvers();
const watchdog = setTimeout(() => process.exit(124), 25000);
const access = createWorkerAccess({
  store, changed() {}, enabled: async () => true, machines: () => null,
  status: (state, plans) => poolStatus(state, plans, () => null, Date.now()),
  wake() {
    const state = read();
    if (state.messages.length === 2 && state.messages.every(m => !m.pending.length)) settled.resolve();
    else access.flush(state);
  },
  async postSynthetic(session, note) {
    const ack = once(process, "message");
    publish({ kind: "notice", session, note });
    const [result] = await ack;
    if (result !== "accepted") throw new Error("Delivery refused");
  },
});
function act(key, action, input, stale = false) {
  const { attempt } = initial.tasks.find(t => t.key === key);
  return access.workerAction(attempt.sessionId, pool, action, input, undefined, stale ? "expired" : attempt.fence);
}

try {
  if (mode === "start") {
    const send = (text, stale) => act("api", "squad.message", { to: { task: "ui" }, text }, stale);
    assert.throws(() => send("Rejected", true), { statusCode: 403 });
    const messages = [send("Book A for 31 cents"), send("Book A for 31 cents"), send("Book B for 44 cents")];
    publish({ kind: "queued", unauthorized: true, ids: messages.map(m => m.id), recipients: messages.map(m => m.recipients) });
  } else if (mode === "resume") {
    publish({ kind: "restored" });
    access.flush(initial);
  }
  if (mode !== "read") await settled.promise;
  const first = act("ui", "squad.messages", { limit: 1 });
  const second = act("ui", "squad.messages", { after: first.after });
  const pages = [first, second].map(({ messages, after, hasMore }) =>
    ({ ids: messages.map(m => m.id), texts: messages.map(m => m.text), after, more: hasMore }));
  publish({ kind: mode === "read" ? "reopened" : "completed", pages });
} finally {
  clearTimeout(watchdog);
  access.shutdown();
  store.close();
  process.disconnect();
}
