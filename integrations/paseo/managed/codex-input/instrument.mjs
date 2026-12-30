import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

function after(file, anchor, extra) {
  const source = readFileSync(file, "utf8");
  assert.equal(source.split(anchor).length, 2, file + " has changed");
  writeFileSync(file, source.replace(anchor, () => anchor + extra));
}

const transport = "src/server/agent/providers/codex/app-server-transport.ts";
after("src/server/websocket-server.ts", "      dispatch: async (batch) => {", `
        process.send?.({ type: "ak:batch", value: { agent: batch.recipientId, ids: batch.messageIds } });
`);
after(transport, '    const serialized = JSON.stringify(payload);', `
    if (method === "turn/start" && isRecord(params)) {
      process.send?.({ type: "ak:wire", value: { pid: this.child.pid, agent: this.getTraceContext().agentId,
        rpc: id, thread: params.threadId, client: params.clientUserMessageId ?? null } });
    }
`);
after(transport, "        if (!pending) return;", `
        if (pending.method === "turn/start") {
          const turn = isRecord(raw.result) && isRecord(raw.result.turn) ? raw.result.turn : null;
          process.send?.({ type: "ak:reply", value: { pid: this.child.pid, rpc: id,
            turn: turn?.id ?? null, error: Boolean(raw.error) } });
        }
`);
after(transport, "    if (isJsonRpcNotification(raw)) {", `
      const p = raw.params;
      if (isRecord(p)) {
        if (raw.method === "item/started" && isRecord(p.item) && p.item.type === "userMessage") {
          process.send?.({ type: "ak:input", value: { pid: this.child.pid, thread: p.threadId, turn: p.turnId,
            id: p.item.id, client: p.item.clientId ?? null } });
        }
        if (raw.method === "turn/completed" && isRecord(p.turn)) {
          process.send?.({ type: "ak:terminal", value: { pid: this.child.pid, thread: p.threadId,
            turn: p.turn.id, status: p.turn.status } });
        }
      }
`);
