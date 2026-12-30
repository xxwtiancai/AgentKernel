import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { openAllocator, openBudget } from "agentkernel-scheduler/sqlite";

const [{ path, scope, ledger, identity, rules }] = await once(process, "message");
const db = new DatabaseSync(path);
try {
  db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
  const queue = openAllocator(db, "machines");
  const budget = openBudget(db, identity.account, rules);
  const gate = once(process, "message");
  process.send(budget.read(10)[0].held);
  await gate;
  const cycle = { id: scope, budget: 1, requested: scope, leaseMs: 100 };
  const result = queue.step(cycle, 10, grant =>
    budget.reserve(grant, { ceiling: { requests: 1 } }, 10, identity).status === "reserved");
  if (result.status === "reserved") {
    const { grant } = result;
    if (!queue.claim(grant, 10, identity) || !budget.claim(grant, 10, identity)) throw new Error("Grant lost");
    appendFileSync(ledger, JSON.stringify({ grant: grant.id, scope, pid: process.pid }) + "\n", { flush: true });
    if (!budget.observe(grant, { requests: 1 }, 10, identity)) throw new Error("Missing request charge");
  } else if (result.status !== "refused") throw new Error("Unexpected resource denial");
  queue.close();
} finally {
  db.close();
}
