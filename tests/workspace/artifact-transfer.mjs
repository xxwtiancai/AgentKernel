import { appendFileSync } from "node:fs";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { openArtifactReceiver } from "agentkernel-scheduler/artifacts";

const { file, record, authority, grant, payload, beforeCommit } = (await once(process, "message"))[0];
const db = new DatabaseSync(file);
const receiver = openArtifactReceiver(db, authority.identity.scope, () => ({ ...authority, grant }));
const write = () => appendFileSync(record, JSON.stringify({ event: "accepted", id: grant.id, pid: process.pid }) + "\n",
  { flush: true, mode: 0o600 });
if (beforeCommit) {
  db.exec("BEGIN IMMEDIATE");
  receiver.accept(grant, new Uint8Array(payload));
} else {
  receiver.accept(grant, new Uint8Array(payload));
  write();
}
process.kill(process.pid, "SIGKILL");
