import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, constants, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

assert.ok(realpathSync(".").endsWith("/apps/server/src/orchestration-v2"));
const file = "ProviderContinuationService.ts";
let source = readFileSync(file, "utf8");
assert.equal(createHash("sha256").update(source).digest("hex"),
  "f1af43bd01023cd2d6f551f097816e0aa0c3e5564ad9ff0b8ef0efcf0ab15b8f");

function replace(anchor, next) {
  assert.equal(source.split(anchor).length, 2, "Unexpected T3 continuation source");
  source = source.replace(anchor, () => next);
}
source = 'import { decideCompletion } from "./ak-consumer/route.mjs";\n' + source;
const decision = `decideCompletion(
            requests, request.threadId, projection, completion,
            currentDelegatedCompletionDelivery, isUndeliveredMailboxSteer,
          )`;
replace("const delivery = currentDelegatedCompletionDelivery(projection, completion);",
  `const ticket = ${decision};
          const delivery = ticket.delivery;`);
const allocate = "          const commandId = yield* ids.allocate.command({";
const dispatch = "          yield* threads\n            .dispatch({";
const recheck = "          if (!ticket.current()) return yield* requests.offer(request);\n";
replace(allocate, recheck + allocate);
replace(dispatch, recheck + dispatch);
replace("if (currentDelegatedCompletionDelivery(projection, completion) !== undefined) {",
  `if (${decision}.delivery !== undefined) {`);
for (const name of ["route.mjs", "route.d.mts"]) {
  copyFileSync(new URL(name, import.meta.url), join("ak-consumer", name), constants.COPYFILE_EXCL);
}
writeFileSync(file, source);
