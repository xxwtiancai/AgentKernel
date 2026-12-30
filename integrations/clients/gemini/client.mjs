import assert from "node:assert/strict";
import { createCliSession, readCliResult } from "agentkernel-scheduler/clients";
import { alias, digest, gateway, system } from "./gateway.mjs";

const format = { client: "gemini", model: alias, instruction: system };

function verify(result, observed) {
  assert.equal(digest(result.text), digest(observed.text));
  assert.deepEqual([result.inputTokens, result.outputTokens], [observed.inputTokens, observed.outputTokens]);
  return result;
}

export function finalReply(rows, prompt, observed) {
  return verify(readCliResult(format, rows, prompt), observed);
}

export function geminiClient({ home, binary, log, observe }) {
  const id = "gemini-private-queue";
  let started = false;
  return {
    id,
    async run(prompt, execution) {
      assert.equal(process.env.GITHUB_ACTIONS, "true");
      assert.equal(started, false);
      started = true;
      const signal = AbortSignal.any([execution.signal, AbortSignal.timeout(1_140_000)]);
      signal.throwIfAborted();
      const local = await gateway(log, prompt, signal);
      try {
        const client = createCliSession({ ...format, id, binary, root: home, endpoint: local.url,
          timeoutMs: 1_140_000, observe });
        try {
          const result = await client.run(prompt, { ...execution, signal });
          assert.deepEqual(await client.run(prompt, { ...execution, signal }), result);
          await assert.rejects(client.run(prompt, { ...execution, grant: "another-turn", signal }), { code: "failed", reason: "unsupported" });
          return verify(result, local.result());
        } finally {
          await client.close();
        }
      } finally {
        await local.close();
      }
    },
  };
}
