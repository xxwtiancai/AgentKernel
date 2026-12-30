import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { openTerminal } from "agentkernel-scheduler/terminal";

const basket = process.argv.slice(2);
if (!basket.length || basket.length > 20 || basket.some(x => !["coffee", "tea"].includes(x))) {
  throw new Error("Supply one to twenty items. Choose coffee or tea.");
}
const cwd = mkdtempSync(join(tmpdir(), "ak-checkout-"));
const db = new DatabaseSync(join(cwd, "review.sqlite"));
const terminal = { scope: "shop", workspace: "store", pane: "checkout", instance: "local", generation: 1,
  sessionId: "cashier", rootTaskId: "order", taskId: "price", attemptId: "first", grant: "once" };
const issued = { authorized: true, terminal, connection: "cli", lease: 1, actor: "operator", sizeVersion: 1,
  permissions: ["read", "start", "input", "release"] };
const processView = openTerminal(db, { terminal, cwd, worker: fileURLToPath(new URL("./worker.mjs", import.meta.url)),
  input: { prices: { tea: 150, coffee: 290 } }, choices: ["tea", "coffee", "checkout"], timeoutMs: 8000,
}, () => issued);
try {
  const exit = processView.start();
  while (true) {
    const { entries, receipt } = processView.history();
    if (receipt) throw new Error("Worker stopped before checkout");
    if (entries.some(entry => entry.kind === "progress" && entry.value.ready === true)) break;
    await delay(20);
  }
  const pane = processView.attach();
  for (const [i, choice] of [...basket, "checkout"].entries()) {
    pane.send({ sequence: i + 1, id: "line-" + (i + 1), choice });
  }
  pane.detach();
  const receipt = await exit;
  const final = processView.history().entries.at(-1);
  if (receipt.status !== "succeeded" || final.kind !== "result") throw new Error("Unconfirmed checkout");
  console.log(JSON.stringify(final.value));
} finally {
  await processView.release();
  db.close();
  rmSync(cwd, { recursive: true, force: true });
}
