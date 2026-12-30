import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const expected = {
  plugin: { service: true, account: false, origin: false, host: false, dataDir: false },
  serviceOwner: true,
  ownerTransport: "local_ipc",
  ownerMethod: "local_credential",
  refused: ["plugin", "payload", "loopback", "native-ceiling", "bridge-ceiling", "host", "conflict"],
  native: ["active", "paused"],
  bridge: ["active", "paused", "paused"],
  sameHandle: true,
  pauseCalls: ["native", "bridge"],
  schedules: 2,
  runs: 0,
  tasks: ["succeeded"],
};
function judge(result) {
  assert.deepEqual(result.observed, expected);
  assert.ok(result.elapsedMs > 0 && result.maxRSSKiB > 0);
}
if (process.argv[2]) {
  judge(JSON.parse(readFileSync(process.argv[2], "utf8")));
  console.log(JSON.stringify({ host: "0.22.4", checked: "HP13 owner IPC and plugin refusal" }));
} else {
  const valid = { observed: expected, elapsedMs: 1, maxRSSKiB: 1 };
  judge(valid);
  const faults = [
    x => { x.plugin.account = true; }, x => { x.plugin.service = false; }, x => { x.serviceOwner = false; },
    x => { x.ownerMethod = "plugin"; }, x => { x.ownerTransport = "local"; },
    x => x.pauseCalls.push("bridge"), x => x.pauseCalls.pop(), x => x.tasks.push("ready"),
    x => x.bridge.pop(), x => { x.sameHandle = false; }, x => x.runs++,
    ...expected.refused.map((_, i) => x => x.refused.splice(i, 1)),
  ];
  for (const corrupt of faults) {
    const invalid = structuredClone(valid);
    corrupt(invalid.observed);
    assert.throws(() => judge(invalid), assert.AssertionError);
  }
  console.log(JSON.stringify({ equivalent: true, rejected: faults.length }));
}
