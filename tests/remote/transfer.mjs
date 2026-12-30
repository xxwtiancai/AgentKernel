import assert from "node:assert/strict";
import { createHash, createPublicKey, generateKeyPairSync, sign as issue, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";

export const trials = ["normal", "crash-1", "crash-2", "crash-3"];
export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
export const read = path => readFileSync(path, "utf8");
export const save = (path, bytes) => writeFileSync(path, bytes, { mode: 0o600, flag: "wx", flush: true });

export function host() {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.platform, "linux");
  assert.notEqual(process.getuid(), 0);
  assert.ok(Object.keys(networkInterfaces()).every(name => name === "lo"));
  for (const key of Object.keys(process.env)) {
    assert.ok(["HOME", "PATH", "GITHUB_ACTIONS", "CI"].includes(key), "Unexpected process environment");
  }
  return digest(read("/proc/sys/kernel/random/boot_id").trim());
}

export function sign(file, payload) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicDer = publicKey.export({ format: "der", type: "spki" });
  const signature = issue(null, Buffer.from(JSON.stringify(payload)), privateKey).toString("base64");
  save(file, JSON.stringify({ payload, signature, signer: publicDer.toString("base64") }) + "\n");
  return digest(publicDer);
}

export function open(file, fingerprint) {
  const { payload, signer, signature } = JSON.parse(read(file));
  const der = Buffer.from(signer, "base64");
  assert.equal(digest(der), fingerprint);
  const key = createPublicKey({ key: der, format: "der", type: "spki" });
  assert.ok(verify(null, Buffer.from(JSON.stringify(payload)), key, Buffer.from(signature, "base64")));
  return payload;
}

export function target(run) {
  return { environmentId: "remote-aggregate", instance: "receiver/" + run, pairGeneration: 1 };
}

export function operation(run, name, inputDigest) {
  assert.ok(trials.includes(name));
  return { scope: "report/" + run, project: "receipts", principal: "controller", provider: "totals-v1",
    session: "orders", task: name, attempt: "1", requestId: run + "/" + name,
    inputDigest, target: target(run) };
}

export const authority = (operation, connectionGeneration) => ({
  operation, authorized: true, connectionGeneration, writerFenced: false, retryAuthorized: false,
});
