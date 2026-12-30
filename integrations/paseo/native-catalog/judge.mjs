import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [, , table, out] = process.argv;
const rows = readFileSync(table, "utf8").trimEnd().split("\n").slice(1).map(line => {
  const [name, group, scope, permission, requirements] = line.split("\t");
  return { name, group, scope, permission, requirements };
});
assert.equal(rows.length, 71);
assert.equal(new Set(rows.map(r => r.name)).size, rows.length);
const expected = {
  ownerIpc: rows.filter(r => r.scope === "both"),
  ownerAgent: rows.filter(r => !["browser", "voice"].includes(r.group)),
};
expected.restrictedAgent = expected.ownerAgent;
expected.preexistingAgent = expected.ownerAgent;
expected.disabledAgent = expected.ownerAgent.filter(r => r.name !== "send_terminal_keys");
expected.schedulesOff = expected.disabledAgent.filter(r => r.group !== "schedules");
assert.deepEqual(Object.values(expected).map(entries => entries.length), [40, 47, 47, 47, 46, 35]);

function judge(sample) {
  assert.equal(sample.version, "0.23.1");
  assert.equal(sample.phase, "complete");
  assert.equal(sample.pluginsEnabled, false);
  assert.deepEqual(sample.groups, { orchestration: true, schedules: true, changeRequests: true, browser: false });
  assert.equal(sample.distinctAccounts, true);
  assert.equal(sample.sameWorkspace, true);
  assert.equal(sample.distinctAgents, 3);
  assert.equal(sample.deviceConfig, "access_denied");
  assert.equal(sample.modelRequests, 0);
  assert.deepEqual(sample.restrictedPermissions, ["workspace.read", "workspace.write"]);
  assert.deepEqual(Object.keys(sample.catalogs), Object.keys(expected));
  const summary = {};
  for (const [label, names] of Object.entries(expected)) {
    const { caller, schedules, disabled, complete, pages, tools } = sample.catalogs[label];
    assert.equal(caller, label === "ownerIpc" ? "owner-ipc" : "agent-token");
    assert.equal(schedules, label !== "schedulesOff");
    assert.deepEqual(disabled, ["disabledAgent", "schedulesOff"].includes(label) ? ["send_terminal_keys"] : []);
    assert.equal(complete, true);
    assert.ok(Number.isInteger(pages) && pages > 0 && pages <= 16);
    assert.deepEqual(tools.map(t => t.name).sort(), names.map(t => t.name).sort(), label);
    for (const tool of tools) assert.match(tool.schema, /^[0-9a-f]{64}$/);
    summary[label] = tools.length;
  }
  return summary;
}

if (!out) {
  const fixture = { version: "0.23.1", phase: "complete", distinctAccounts: true, sameWorkspace: true,
    pluginsEnabled: false, groups: { orchestration: true, schedules: true, changeRequests: true, browser: false },
    distinctAgents: 3, deviceConfig: "access_denied", modelRequests: 0,
    restrictedPermissions: ["workspace.read", "workspace.write"], catalogs: {} };
  for (const [label, names] of Object.entries(expected)) fixture.catalogs[label] = {
    caller: label === "ownerIpc" ? "owner-ipc" : "agent-token", schedules: label !== "schedulesOff",
    disabled: ["disabledAgent", "schedulesOff"].includes(label) ? ["send_terminal_keys"] : [],
    complete: true, pages: 1, tools: names.map(({ name }) => ({ name, schema: "a".repeat(64) })),
  };
  judge(fixture);
  const faults = [
    s => { s.catalogs.ownerIpc.caller = "agent-token"; }, s => { s.pluginsEnabled = true; },
    s => { s.catalogs.disabledAgent.disabled = []; }, s => { s.catalogs.schedulesOff.schedules = true; },
    s => { s.distinctAccounts = false; }, s => { s.distinctAgents = 2; },
    s => { s.sameWorkspace = false; }, s => { s.deviceConfig = "allowed"; },
    s => { s.modelRequests++; }, s => { delete s.catalogs.ownerIpc; },
    s => { s.catalogs.restrictedAgent.complete = false; },
    s => { s.catalogs.ownerAgent.pages = 0; },
    s => { s.catalogs.preexistingAgent.tools[0].schema = "missing"; },
    s => { s.catalogs.ownerAgent.tools[1] = s.catalogs.ownerAgent.tools[0]; },
    s => { s.catalogs.disabledAgent = s.catalogs.ownerAgent; },
    s => { s.catalogs.schedulesOff = s.catalogs.disabledAgent; },
    s => { s.catalogs.restrictedAgent.tools.pop(); },
    s => { s.restrictedPermissions.push("workspace.manage"); },
  ];
  for (const mutate of faults) {
    const bad = structuredClone(fixture);
    mutate(bad);
    assert.throws(() => judge(bad), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: faults.length }));
} else {
  const sample = JSON.parse(readFileSync(join(out, "observed.json"), "utf8"));
  const catalogs = Object.entries(sample.catalogs);
  const projection = rows.map(row => {
    const visibility = Object.fromEntries(catalogs.map(([label, catalog]) => {
      const entry = catalog.tools.find(t => t.name === row.name);
      return [label, entry?.schema ?? (catalog.complete ? "not-listed" : "unknown")];
    }));
    return { ...row, visibility };
  });
  writeFileSync(join(out, "visibility.jsonl"), projection.map(r => JSON.stringify(r)).join("\n") + "\n");
  const schemaDifferences = projection.filter(({ visibility: v }) =>
    v.ownerAgent !== v.restrictedAgent).map(({ name }) => name);
  console.log(JSON.stringify({ listed: judge(sample), schemaDifferences, invocation: "untested" }));
}
