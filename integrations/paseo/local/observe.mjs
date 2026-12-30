import assert from "node:assert/strict";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { sep } from "node:path";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.ok(realpathSync(".").startsWith(realpathSync(process.env.RUNNER_TEMP) + sep));
function replace(file, anchor, value) {
  const text = readFileSync(file, "utf8");
  assert.equal(text.split(anchor).length, 2, file);
  writeFileSync(file, text.replace(anchor, () => value));
}

const source = "src/server/";
const select = "  const { selected } = selectWork(";
replace(source + "ak-notifications.ts", select,
  '  if (allStates.length) process.send?.({ type: "ak:policy", path: "kernel" });\n' + select);
const native = "  let mostRecentPresentIndex: number | null = null;";
replace(source + "agent-attention-policy.ts", native,
  '  if (allStates.length) process.send?.({ type: "ak:policy", path: "native" });\n' + native);

const marker = "    if (delivery.status === \"suppressed\") {";
replace(source + "plugins/notifications.ts", marker, `
    if (pluginId === "ak-local-alerts" && pause) {
      const gate = pause;
      pause = undefined;
      process.send?.({ type: "ak:held", notificationId });
      await gate.promise;
    }
` + marker);
const module = source + "plugins/notifications.ts";
writeFileSync(module, `import { localNotifications } from "../notifications/index.js";
let pause;
let resume;
process.on("message", message => {
  if (message?.type !== "ak:control") return;
  let result;
  if (message.op === "pause") {
    pause = Promise.withResolvers();
    resume = pause.resolve;
  } else if (message.op === "resume") {
    resume();
    resume = undefined;
  } else {
    try {
      result = localNotifications.switchMode(message.expected, message.op);
    } catch (error) {
      if (error.code !== "stale") throw error;
      result = "stale";
    }
  }
  process.send?.({ type: "ak:control", id: message.id, result });
});
` + readFileSync(module, "utf8"));
