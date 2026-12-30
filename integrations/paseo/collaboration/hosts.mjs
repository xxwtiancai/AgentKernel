import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [, , dir, version] = process.argv;
assert.ok(["0.22.4", "0.23.1"].includes(version));
const read = file => readFileSync(join(dir, file), "utf8").trim();
const build = { codex: read("client.txt"), claude: read("claude.txt"), plugin: read("review.sha256") };
assert.deepEqual(build, {
  codex: "codex-cli 0.180.0",
  claude: "2.1.150 (Claude Code)",
  plugin: "87d53d08a8eeeba984bf80adb67e6ef4bf14577d49bc844bf7ab1e3dae470617  ak-review-0.2.0-g3.14.tar.gz",
});
const rows = ["routes", "native", "managed"].map(arm => {
  const file = arm === "routes" ? "routes.json" : join(arm, "pair.json");
  const row = JSON.parse(read(file));
  assert.equal(row.host, version);
  assert.equal(row.arm, arm);
  assert.match(row.scope, /^[0-9a-f]{64}$/);
  assert.match(row.operator, /^[0-9a-f]{64}$/);
  if (version === "0.22.4") {
    const { transport, principal, authMethod, permissions, plugin } = row.legacy;
    assert.equal(transport, "local_ipc");
    assert.equal(principal, "owner");
    assert.equal(authMethod, "local_credential");
    assert.deepEqual(plugin, { service: true, account: false, origin: false, host: false, dataDir: false });
    for (const key of ["access.manage", "workspace.manage", "workspace.write"]) assert.ok(permissions.includes(key));
  } else assert.equal(row.legacy, undefined);
  return row;
});
for (const row of rows.slice(1)) assert.deepEqual(row.legacy, rows[0].legacy);
for (const key of ["scope", "operator"]) assert.equal(new Set(rows.map(row => row[key])).size, rows.length);
console.log(JSON.stringify({ version, build, principals: rows.length, legacy: rows[0].legacy }));
