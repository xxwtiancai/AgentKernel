import { readFileSync, writeFileSync } from "node:fs";
import "../instrument.mjs";

function before(file, anchor, probe) {
  const input = readFileSync(file, "utf8");
  const pieces = input.split(anchor);
  if (pieces.length !== 2) throw new Error("Nonunique anchor in " + file + ": " + anchor);
  writeFileSync(file, pieces[0] + probe + anchor + pieces[1]);
}

if (process.argv[2] === "native") {
  const test = "Orchestrator.control-reads.test.ts";
  before(test, 'import * as NodeSqlite from "node:sqlite";',
    'import { ProviderContinuationRequests } from "@t3tools/provider-core/server/ProviderContinuationRequests";\n');
  before(test, "    globalThis.__akT3 = trace;", `
    const requests = yield* ProviderContinuationRequests;
    assert.equal(typeof requests.settled, "function");
    const received = [];
    const dispatched = [];
    trace.take = request => received.push(request);
    trace.send = command => dispatched.push(command);
`);
  before("ProviderContinuationService.ts", "        // The interrupted turn is already cancelled,", `
        globalThis.__akT3?.take(request);
`);
  before("ThreadManagementService.ts", "    const result = ensureCommandTranscripts(command).pipe(", `
    if (command.type === "message.dispatch") globalThis.__akT3?.send(command);
`);
  before(test, "    delete globalThis.__akT3;", `
    const pending = requests.settled(parentThreadId);
    if (pending !== undefined) yield* pending;
    trace.settled = requests.settled(parentThreadId) === undefined;
    trace.received = received.map(r => r.delivery);
    trace.dispatched = dispatched.map(c => c.dispatchMode.type);
    const rows = yield* sql\`SELECT m.message_id, m.payload_json AS message,
      r.status, r.payload_json AS work
      FROM orchestration_v2_projection_messages m
      JOIN orchestration_v2_projection_runs r ON r.thread_id = m.thread_id AND r.run_id = m.run_id
      WHERE m.thread_id = \${parentThreadId}
        AND json_extract(m.payload_json, '$.delegatedCompletion.parentRunId') = \${parentRun.id}\`;
    trace.committed = rows.map(row => row.status);
    const [request] = received;
    const [command] = dispatched;
    const [row] = rows;
    const message = row && JSON.parse(row.message);
    const work = row && JSON.parse(row.work);
    const wake = request?.delegatedCompletion;
    const bound = m => m?.parentRunId === parentRun.id && m.generation === wake?.generation &&
      m.taskIds.length === 1 && m.taskIds[0] === finished.id;
    trace.sameBinding = !!wake && wake.parentRunId === parentRun.id && wake.generation === 1 &&
      request.threadId === parentThreadId && request.providerThreadId === parentRun.providerThreadId &&
      command?.threadId === parentThreadId && command.messageId === wake.messageId &&
      bound(command.delegatedCompletion) && row?.message_id === wake.messageId &&
      message.id === wake.messageId && message.createdBy === "agent" && message.creationSource === "server" &&
      bound(message.delegatedCompletion) && work.userMessageId === wake.messageId && work.startedAt === null;
`);
}
