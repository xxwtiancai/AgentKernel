import assert from "node:assert/strict";
import { buildAgentContext } from "./host/src/cli/discovery/agent-context.ts";
import { withFullRecordFlag } from "./host/src/cli/specs/orchestration-full-record-flag.ts";
import { ORCHESTRATION_COMMAND_SPECS } from "./host/src/cli/specs/orchestration.ts";
import { teammateMethodClass, teammateViewWindowMode } from "./host/src/main/bots/team-share/teammate-rules.ts";
import { DECLARED_RPC_CALLERS } from "./host/src/main/runtime/rpc/callers/declared-rpc-callers.generated.ts";
import { denyRpcMethodForCaller } from "./host/src/main/runtime/rpc/callers/rpc-caller-scope.ts";
import { MOBILE_RPC_METHOD_ROUTES } from "./host/src/main/runtime/rpc/server/runtime-rpc-mobile-method-routing.ts";
import { isOrchestrationMutation, isRetiredOrchestrationMethod }
  from "./host/src/shared/orchestration/orchestration-rpc-contract.ts";
import { RUNTIME_CAPABILITIES } from "./host/src/shared/remote-runtime/protocol/protocol-version.ts";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.notEqual(process.getuid(), 0);
assert.equal(process.permission.has("child"), false);
assert.equal(process.permission.has("fs.write"), false);
const specs = ORCHESTRATION_COMMAND_SPECS.map(withFullRecordFlag);
for (const { path } of specs) {
  assert.equal(path.length, 2);
  assert.equal(path[0], "orchestration");
}
const { commands, schemaVersion } = buildAgentContext(specs);
const cli = commands.map(({ path, flags }) => ({ name: path[1], flags }))
  .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const hidden = specs.filter(spec => spec.hidden).map(spec => spec.path[1]).sort();

const user = { kind: "bot-share", botId: "catalog", accountId: "fixture", workspaceTier: true };
const profiles = {
  phone: { kind: "mobile" },
  teammate: user,
  member: { ...user, member: true },
  paused: { ...user, paused: true }
};
const prefix = "orchestration.";
const names = Object.keys(DECLARED_RPC_CALLERS).filter(method => method.startsWith(prefix)).sort();
const rpc = {};
for (const method of names) {
  const row = {
    route: MOBILE_RPC_METHOD_ROUTES.get(method) ?? null,
    reach: teammateMethodClass(method),
    view: teammateViewWindowMode(method),
    retired: isRetiredOrchestrationMethod(method)
  };
  for (const [profile, caller] of Object.entries(profiles)) {
    // These four scope branches depend on the method name, without a pairing grant or a chat share rule.
    const rejection = denyRpcMethodForCaller(caller, method, undefined, undefined);
    assert.ok(rejection === null || typeof rejection === "string" && rejection.length > 0);
    row[profile] = rejection === null;
  }
  rpc[method.slice(prefix.length)] = row;
}

const check = params => isOrchestrationMutation("orchestration.check", params);
const mutations = {
  check: check({}), peek: check({ peek: true }), acknowledgePeek: check({ peek: true, ack: "a" }),
  all: check({ all: true }), unreadFalse: check({ unread: false }),
  dispatch: isOrchestrationMutation("orchestration.dispatch", {}),
  dryRun: isOrchestrationMutation("orchestration.dispatch", { dryRun: true })
};
const capabilities = RUNTIME_CAPABILITIES.filter(id => id.startsWith(prefix)).sort();
console.log(JSON.stringify({ schema: schemaVersion, cli, hidden, rpc, capabilities, mutations }));
