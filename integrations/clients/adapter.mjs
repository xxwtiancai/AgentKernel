import assert from "node:assert/strict";
import { cliFailure, openCodeConfig as config, createCliSession, readCliResult } from "agentkernel-scheduler/clients";
import { hash, model } from "./meter.mjs";

export const instruction = "Answer the supplied queue question using only the job name. Do not call tools.";

export { cliFailure };
export const openCodeConfig = url => config(url, model, instruction);
export const clientResult = (client, rows, prompt) => readCliResult({ client, model, instruction }, rows, prompt);

export function judge(observed, measured, expected) {
  assert.ok(measured.text.trim().length > 0);
  assert.equal(observed.system, measured.system);
  assert.equal(hash(observed.text), hash(measured.text));
  assert.equal(observed.text.trim(), expected);
}

export function cliSession({ name, binary, home, url, observe }) {
  return createCliSession({ client: name, id: name + "-isolated", binary, model,
    root: home, instruction, endpoint: url, timeoutMs: 1_135_000, observe });
}
