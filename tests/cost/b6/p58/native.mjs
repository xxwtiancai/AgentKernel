import assert from "node:assert/strict";
import { appendFileSync, constants, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineExtension, defineTask, Harness, InboxDoc, ROOT_CONVERSATION_ID }
  from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [mode, variant] = process.argv.slice(2);
assert.equal(realpathSync(fileURLToPath(import.meta.resolve("@earendil-works/pi-durable"))),
  realpathSync(new URL("./packages/durable/src/index.ts", import.meta.url)));
assert.equal(realpathSync(fileURLToPath(import.meta.resolve("@earendil-works/pi-ai/models"))),
  realpathSync(new URL("./packages/ai/dist/models.js", import.meta.url)));
const file = "session.sqlite";
const requestId = "bill-cart-17";
const reportKey = "report-cart-17";
const otherKey = "neighbor";
const workflow = "orders.calculate";
const write = data => ({ type: "write", requestId, entry: { kind: "orders.invoice", data } });
const notice = data => ({ type: "input", whenBusy: "followUp", whenIdle: "reject",
  content: JSON.stringify(data), requestId: reportKey });
const save = data => writeFileSync(mode + ".json", JSON.stringify(data) + "\n",
  { flag: constants.O_SYNC | constants.O_CREAT | constants.O_WRONLY | constants.O_EXCL, mode: 0o600 });

const Invoice = defineTask({
  name: workflow, version: 1, initial: () => ({ phase: "open" }),
  phases: {
    open: (task, runtime, ctx) => runtime.commit(async tx => {
      const child = await tx.createConversation({ ownership: { kind: "task", taskId: task.id } });
      return { status: "running", checkpoint: { phase: "calculate", child: child.id } };
    }, ctx),
    calculate: async (task, runtime, ctx) => {
      const child = await runtime.conversation(task.state.checkpoint.child, ctx);
      const { order, units, unitPrice } = task.input;
      const result = { order, cents: units * unitPrice };
      appendFileSync("effects.jsonl", JSON.stringify(result) + "\n",
        { flag: constants.O_SYNC | constants.O_CREAT | constants.O_APPEND | constants.O_WRONLY, mode: 0o600 });
      const report = await child.submit(write(result), ctx);
      const receipt = await report.wait(ctx);
      assert.equal(receipt.status, "done");
      return runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: {
        child: child.id, submission: receipt.id, entry: receipt.entry, request: receipt.requestId, value: result,
      } } }), ctx);
    },
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
});
async function open() {
  const registry = createRegistry();
  registry.install(defineExtension({ name: "billing", tasks: [Invoice] }));
  return Harness.open(await openNodeSqliteStorage(file), {
    models: createModels(), registry, settings: { afterFailedRun: "keep" },
  }, context);
}

async function create() {
  const harness = await open();
  const parent = await harness.root(context);
  const task = await parent.commit(tx => tx.createTask(Invoice, { order: "cart-17", units: 7, unitPrice: 125 },
    { ownership: { kind: "conversation" }, background: true }), context);
  const completed = await harness.waitForTask(task, context);
  assert.equal(completed.state.outcome.status, "completed");
  const result = completed.state.outcome.result;
  // Submit all three in the same turn. No provider is installed. Pi retains follow-ups on a failed run.
  const [occupied, report, other] = await Promise.all([
    parent.submit({ type: "input", content: "Inspect the invoice.", requestId: "busy" }, context),
    parent.submit(notice(result.value), context),
    parent.submit({ type: "input", content: "hold", whenBusy: "steer", whenIdle: "reject", requestId: otherKey }, context),
  ]);
  const settled = await occupied.wait(context);
  assert.equal(settled.status, "unanswered");
  assert.equal((await report.status(context)).status, "queued");
  assert.equal((await other.status(context)).status, "queued");
  const queued = (await harness.snapshot(InboxDoc, parent.id, context)).items;
  const withdrawal = await report.abort(context);
  save({ ...result, parent: parent.id, task, report: report.id, other: other.id, queued, withdrawal,
    blocker: settled.reason });
  if (variant === "lost") process.kill(process.pid, "SIGKILL");
  await harness.close(context);
}

async function readStore() {
  const storage = await openNodeSqliteStorage(file);
  try {
    const parent = ROOT_CONVERSATION_ID;
    const [task] = (await storage.scanTasks({ kind: workflow }, 2, undefined, context)).items;
    assert.equal(task.conversationId, parent);
    assert.equal(task.background, true);
    assert.equal(task.state.status, "terminal");
    assert.equal(task.state.outcome.status, "completed");
    const result = task.state.outcome.result;
    const child = await storage.conversation(result.child, context);
    assert.deepEqual(child.owner, { conversationId: parent, taskId: task.id });
    const find = (id, key) => storage.submissionByRequest(id, key, context);
    const bill = await find(child.id, requestId);
    assert.equal(bill.status, "done");
    assert.equal(bill.type, "write");
    const entry = await storage.entry(child.id, bill.entry, context);
    assert.equal(entry.entry.kind, "orders.invoice");
    assert.deepEqual(entry.entry.data, result.value);
    assert.equal(entry.entry.id, result.entry);
    assert.equal(bill.id, result.submission);
    assert.equal(await find(parent, requestId), undefined);
    assert.equal(await find(child.id, reportKey), undefined);
    const report = await find(parent, reportKey);
    assert.equal(report.type, "input");
    const other = await find(parent, otherKey);
    assert.equal(other.status, "queued");
    const parentRows = (await storage.scanSubmissions({ conversationId: parent }, 4, undefined, context)).items;
    const childRows = (await storage.scanSubmissions({ conversationId: child.id }, 2, undefined, context)).items;
    const entries = (await storage.scanEntries({ conversationId: child.id }, 2, undefined, context)).items;
    const tasks = (await storage.scanTasks({ kind: workflow }, 2, undefined, context)).items;
    return { task: task.id, parent, child: child.id, submission: bill.id, entry: entry.entry.id, request: bill.requestId,
      value: entry.entry.data, commit: entry.commitSeq, report: report.id, other: other.id,
      reportState: report.status, reason: report.reason, reportEntries: Number(report.entry !== undefined),
      pending: parentRows.filter(row => row.status === "queued").map(row => row.id),
      childCount: childRows.length, parentCount: parentRows.length, childEntries: entries.length, taskCount: tasks.length };
  } finally {
    await storage.close(context);
  }
}

if (mode === "before") {
  await create();
} else if (mode === "after") {
  const saved = await readStore();
  const harness = await open();
  const parent = await harness.root(context);
  const child = await harness.conversation(saved.child, context);
  const original = await harness.submission(saved.report, context);
  assert.equal((await original.status(context)).reason, "aborted");
  const receipt = await child.submit(write(saved.value), context);
  assert.equal(receipt.id, saved.submission);
  assert.equal((await receipt.wait(context)).entry, saved.entry);
  const repeated = await parent.submit(notice(saved.value), context);
  assert.equal(repeated.id, saved.report);
  assert.equal((await repeated.wait(context)).reason, "aborted");
  assert.deepEqual((await harness.snapshot(InboxDoc, parent.id, context)).items.map(item => item.id), [saved.other]);
  await harness.close(context);
  save(saved);
} else {
  assert.equal(mode, "replay");
  save(await readStore());
}
