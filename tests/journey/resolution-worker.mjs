import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { canonical } from "agentkernel-scheduler/v2";
import { git, gitOutput } from "./fixture.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const request = JSON.parse(readFileSync(new URL("./automated-request.json", import.meta.url), "utf8"));
const target = "refs/heads/policy-check";
const original = "95b4ece7d697719be5b7ce6c1c48d7b763989eb443b5ac0db3e35b763222960a";
const hash = text => createHash("sha256").update(text).digest("hex");
const required = phase => phase === "initial" ? original : request.resolvedSha256;

if (process.argv[2] === "review") {
  const { repository, preview, phase } = JSON.parse(readFileSync(0, "utf8"));
  const { revision, previous, version, tree } = preview;
  const content = ref => gitOutput(repository, "show", ref + ":" + request.path);
  const sha256 = hash(content(revision));
  const paths = git(repository, "diff", "--name-only", previous, tree);
  const passed = sha256 === required(phase) && hash(content(tree)) === sha256 &&
    paths === request.path && (phase === "initial" || hash(content(previous)) === request.previousSha256);
  process.stdout.write(JSON.stringify({ phase, revision, previous, version, tree, sha256, passed, pid: process.pid }));
} else if (process.argv[2] === "policy") {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const input = once(process, "message");
  process.send(publicKey.export({ type: "spki", format: "pem" }));
  const [challenge] = await input;
  const { review } = challenge;
  assert.equal(challenge.source, "automation");
  assert.equal(challenge.principal, "ci-resolution-policy");
  assert.equal(challenge.owner, "selected");
  assert.equal(challenge.request.target, target);
  assert.deepEqual(challenge.request, request);
  assert.equal(review.passed, true);
  assert.ok(["initial", "resolved"].includes(review.phase));
  assert.equal(review.sha256, required(review.phase));
  assert.equal(review.version, challenge.version);
  assert.equal(review.previous, challenge.previous);
  assert.equal(review.revision, challenge.revision);
  const signature = sign(null, Buffer.from(canonical(challenge)), privateKey);
  process.send(signature.toString("base64"), () => process.disconnect());
} else {
  throw new Error("Expected a review or an automated policy check");
}
