import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

function insert(path, anchor, addition) {
  const text = readFileSync(path, "utf8");
  assert.equal(text.split(anchor).length, 2, path + " insertion site");
  writeFileSync(path, text.replace(anchor, () => anchor + addition));
}

insert("src/server/creation/index.ts", "if (input.provision && !record.snapshot.workspace) {", `
        process.send?.({ type: "ak:provision", id: record.snapshot.workspaceId });`);
insert("src/server/creation/index.ts", "          record.snapshot.workspaceId!,\n        );", `
        if (process.env.AK_BOUNDARY === "workspace") {
          process.send?.({ type: "ak:barrier", id: workspace.id });
          await new Promise<never>(() => {});
        }`);
const session = "    const session = await client.createSession(providerLaunchConfig, launchContext, createOptions);";
const agent = "src/server/agent/agent-manager.ts";
insert(agent, "    const launchedOptions = this.launchOptionsFor({ client, own: storedConfig.providerOptions });\n" + session, `
    process.send?.({ type: "ak:connected", id: resolvedAgentId, provider: storedConfig.provider });
    if (process.env.AK_BOUNDARY === "agent") {
      process.send?.({ type: "ak:barrier", id: resolvedAgentId });
      await new Promise<never>(() => {});
    }`);
insert(agent, "    const createOptions = this.buildCreateSessionOptions(options);\n    const launchedOptions = this.launchOptionsFor({ client, own: storedConfig.providerOptions });", `
    process.send?.({ type: "ak:provider", id: resolvedAgentId });`);
