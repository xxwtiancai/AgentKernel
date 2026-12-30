import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { workerReportRefusal } from "./orca.mts";

test("A/B reuse the registered Orca symbol without its terminal or DB imports", () => {
  const source = readFileSync(new URL("orca.mts", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("export function workerReportRefusal")).trimEnd();
  assert.equal(createHash("sha256").update(body).digest("hex"),
    "7d5a01137d98965d6dac1072f80736718d7a858f315328109f5d9e99a2618e4f");
});

for (const workerState of ["ready", "start_unknown", "stop_unknown", "stopping"]) {
  for (const processCurrent of [true, false]) {
    test("OR10 " + workerState + (processCurrent ? " current" : " replaced"), () => {
      const refusal = workerReportRefusal({ dispatchId: "A", from: "review", workerState, processCurrent });
      const expected = workerState === "stopping" ? "dispatch_inactive" :
        processCurrent ? null : "worker_identity_changed";
      assert.equal(refusal?.code ?? null, expected);
    });
  }
}
