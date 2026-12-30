import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.ok(realpathSync(".").startsWith(realpathSync(process.env.RUNNER_TEMP) + "/"));
const path = "src/server/plugins/runtime.ts";
const original = readFileSync(path, "utf8");
assert.equal(createHash("sha256").update(original).digest("hex"),
  "7a70986c6ee98c0a858cf78c6043c2856f62ca8c698afb820d51521e12f2357c");
const anchor = "    const { pluginId, requirements, child, bundle, clientBundle } = input;";
assert.equal(original.split(anchor).length, 2);
writeFileSync(path, original.replace(anchor, anchor + `
    if (pluginId === "ak-review" && process.env.AK_REVIEW_TASK === "handoff") {
      const writer = child.pid;
      if (!writer || !process.send) throw new Error("Expected the installed review process");
      process.send({ type: "witness:writer", writer });
      function interrupt(event: { type?: string, writer?: number }) {
        if (event?.type === "witness:interrupt" && event.writer === writer) {
          child.kill("SIGKILL");
        }
      }
      process.on("message", interrupt);
      child.once("exit", (code, signal) => {
        process.off("message", interrupt);
        process.send?.({ type: "witness:exit", writer, code, signal });
      });
    }`));
