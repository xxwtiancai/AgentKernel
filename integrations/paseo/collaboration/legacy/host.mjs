import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";

const preflight = process.argv[2] === "--preflight";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_OS, "Linux");
assert.ok(realpathSync(".").endsWith("/packages/server"));
if (!preflight) assert.ok(realpathSync(".").startsWith(realpathSync(process.env.RUNNER_TEMP) + sep));
assert.equal(JSON.parse(readFileSync("package.json", "utf8")).version, "0.22.4");

// c0accf5796c054f3c5a7efb20db2e85ea9af049e, plus the independent ak:batch observer.
const session = "src/server/session.ts";
const socket = "src/server/websocket-server.ts";
function read(file) {
  assert.equal(realpathSync(file), resolve(file));
  assert.equal(lstatSync(file).nlink, 1);
  return readFileSync(file, "utf8");
}
const digest = source => createHash("sha256").update(source).digest("hex");
const observer = `
        process.send?.({ type: "ak:batch", value: { agent: batch.recipientId, ids: batch.messageIds } });
`;
function replace(source, anchor, value) {
  assert.equal(source.split(anchor).length, 2, "Expected one legacy anchor: " + anchor);
  return source.replace(anchor, () => value);
}
let inbound = read(session);
let gateway = read(socket);
const original = preflight && !gateway.includes(observer) ? gateway : replace(gateway, observer, "");
assert.equal(digest(original), "4b63250e07c389d4b2f4e4710e7188956fa9d6ee543274092e4d729f30e0b2ef");
assert.equal(digest(inbound), "eff838611722e9a6057f5134c04eed146968e2b6fd9a32469b383b0dd28761fa");
assert.equal(digest(read("src/server/agent/agent-messages/delivery.ts")),
  "aecdefacfac5dc61a19c88763859f8b80e8519c8822704ccf41abc80dde21d68");

const field = "  private readonly authorization: SessionAuthorization;";
const initialize = "    this.authorization = new SessionAuthorization(permissions);";
const parse = "      const { prompt, uploadedImages, clientUploadedImages, attachments } =";
const enqueue = "      const agentId = resolved.agentId;\n\n";
const change = "    const agentId = resolved.agentId;\n    try {\n";
inbound = 'import { captureSender, registered } from "../../legacy/bridge.mjs";\n' + inbound;
inbound = replace(inbound, field, field + `
  private readonly reviewServer: SessionOptions["serverId"];
  private readonly reviewClients: SessionOptions["listConnectedClients"];`);
inbound = replace(inbound, initialize, initialize + `
    this.reviewServer = serverId;
    this.reviewClients = options.listConnectedClients;`);
inbound = replace(inbound, enqueue + parse, enqueue +
  "      captureSender(agentId, msg, this.reviewServer, this.reviewClients);\n" + parse);
inbound = replace(inbound, change + parse, change +
  '      if (registered(agentId)) throw new Error("Review provider switch refused");\n' + parse);

gateway = 'import { admission as reviewAdmission } from "../../legacy/bridge.mjs";\n' + gateway;
gateway = replace(gateway, "          admit: batch.admit,", "          admit: reviewAdmission(batch),");
if (!preflight) {
  writeFileSync(session, inbound);
  writeFileSync(socket, gateway);
}
