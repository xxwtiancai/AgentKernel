import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openArtifacts, openArtifactReceiver } from "agentkernel-scheduler/artifacts";

const scope = "project";
const source = { run: "build", task: "draft", attempt: "first", revision: "branch-1" };
const version = { id: "proposal", source, version: 1, mediaType: "text/plain", expiresAtMs: 500 };
const original = "confidential draft\u0000\n";
const data = new TextEncoder().encode(original);
const principal = actor => ({ actor, instance: actor + "-1", generation: 1, scope });
const owner = principal("author"), recipient = principal("reviewer");
const route = mode => ({ destination: recipient, purpose: "inspect", mode });
const access = identity => ({ authorized: true, identity, nowMs: 100, maxBytes: 128, maxTotalBytes: 256,
  mediaTypes: ["text/plain"], routes: ["bytes", "file", "upload"].map(route) });

function setup(t) {
  const left = mkdtempSync(join(tmpdir(), "ak-source-"));
  const right = mkdtempSync(join("/dev/shm", "ak-destination-"));
  const dir = mkdtempSync(join(right, "files-"));
  const file = join(right, "inbox.sqlite");
  const remote = new DatabaseSync(file), local = new DatabaseSync(join(left, "outbox.sqlite"));
  const sender = access(owner), reader = access(recipient);
  const origin = () => openArtifacts(local, scope, () => sender);
  const store = origin();
  const ref = store.publish(version, data);
  const grant = mode => store.grant(mode, ref, route(mode), 200);
  const target = permit => openArtifactReceiver(remote, scope, () => {
    store.check(permit);
    return { ...reader, grant: permit };
  }, dir);
  t.after(() => {
    local.close();
    remote.close();
    for (const root of [left, right]) rmSync(root, { recursive: true, force: true });
  });
  return { left, right, dir, file, local, remote, sender, reader, store, ref, grant, origin, target };
}

test("M11.3 each reference identifies immutable bytes, revision and attempt", t => {
  const { store, grant, ref, sender } = setup(t);
  assert.equal(ref.sha256, createHash("sha256").update(data).digest("hex"));
  assert.deepEqual(store.publish(version, data), ref);
  assert.throws(() => store.publish(version, new Uint8Array([99])), { code: "conflict" });
  assert.throws(() => store.publish({ ...version, source: { ...source, attempt: "other" } }, data));
  const old = grant("bytes");
  assert.deepEqual(old, grant("bytes"));
  assert.throws(() => store.grant("bytes", ref, route("upload"), 200), { code: "conflict" });
  assert.throws(() => store.grant("x", ref, route("bytes"), 600));
  assert.throws(() => store.grant("x", ref, { ...route("file"), purpose: "publish" }, 200));
  sender.identity = { ...owner, generation: 2 };
  assert.throws(() => store.check(old));
  sender.identity = owner;
  const revised = store.publish({ ...version, version: 2, source: { ...source, revision: "branch-2" } }, data);
  assert.equal(revised.sha256, old.ref.sha256);
  assert.throws(() => store.check(old), { code: "stale" });
  assert.throws(() => grant("bytes"), { code: "stale" });
});

test("M11.5 per-item and aggregate quotas apply before either side accepts data", async t => {
  const { sender, reader, store, grant, target } = setup(t);
  sender.maxTotalBytes = data.length;
  assert.throws(() => store.publish({ ...version, id: "another" }, data), { code: "quota" });
  assert.throws(() => store.publish({ ...version, mediaType: "application/json" }, data));
  const ticket = grant("upload");
  const receiver = target(ticket);
  reader.maxBytes = data.length - 1;
  assert.throws(() => receiver.accept(ticket, data), { code: "quota" });
  reader.maxBytes = data.length;
  reader.maxTotalBytes = data.length;
  reader.mediaTypes = [];
  assert.throws(() => receiver.accept(ticket, data), { code: "denied" });
  reader.mediaTypes = ["text/plain"];
  reader.routes = [route("file")];
  assert.throws(() => receiver.accept(ticket, data), { code: "denied" });
  reader.routes = access(recipient).routes;
  assert.equal((await store.deliver(ticket, receiver)).status, "accepted");
  const second = grant("bytes");
  assert.throws(() => target(second).accept(second, data), { code: "quota" });
  assert.deepEqual(receiver.fetch(ticket, receiver.inspect(ticket).handle), data);
});

test("M11.5 file handoff uses the destination root and keeps original bytes out of receipts", async t => {
  const { left, right, dir, grant, target, store, reader } = setup(t);
  assert.notEqual(lstatSync(left).dev, lstatSync(right).dev);
  writeFileSync(join(left, "proposal"), data);
  writeFileSync(join(right, "proposal"), "same name, different bytes");
  const ticket = grant("file");
  const receiver = target(ticket);
  const result = await store.deliver(ticket, receiver);
  assert.equal(result.status, "accepted");
  const evidence = JSON.stringify({ ticket, result });
  assert.ok(!evidence.includes("confidential") && !evidence.includes(left) && !evidence.includes(right));
  let path;
  await receiver.use(ticket, async item => {
    assert.equal(item.mode, "file");
    path = item.file;
    assert.equal(lstatSync(path).mode & 0o777, 0o600);
    assert.deepEqual([...readFileSync(path)], [...data]);
    assert.equal(readdirSync(dir).length, 1);
  });
  assert.equal(existsSync(path), false);
  assert.equal(readFileSync(join(right, "proposal"), "utf8"), "same name, different bytes");
  reader.identity = { ...recipient, instance: "replacement" };
  await assert.rejects(receiver.use(ticket, () => assert.fail()), { code: "denied" });
});

test("M11.5 original bytes and direct handles require the exact live grant", async t => {
  const { reader, sender, store, grant, target } = setup(t);
  const permit = grant("bytes");
  const receiver = target(permit);
  assert.throws(() => receiver.accept({ ...permit, mode: "file" }, data));
  assert.throws(() => receiver.accept(permit, data.slice(1)), { code: "integrity" });
  assert.equal(receiver.inspect(permit), undefined);
  assert.equal((await store.deliver(permit, receiver)).status, "accepted");
  await receiver.use(permit, item => {
    assert.equal(item.mode, "bytes");
    assert.deepEqual(item.bytes, data);
    item.bytes.fill(0);
  });
  await receiver.use(permit, item => assert.deepEqual(item.bytes, data));
  assert.throws(() => receiver.fetch(permit, receiver.inspect(permit).handle));
  reader.nowMs = 200;
  assert.throws(() => receiver.inspect(permit), { code: "expired" });
  reader.nowMs = 100;
  const upload = grant("upload");
  const peer = target(upload);
  await store.deliver(upload, peer);
  const handle = await peer.use(upload, item => item.handle);
  assert.throws(() => peer.fetch(upload, "wrong"));
  assert.deepEqual(peer.fetch(upload, handle), data);
  assert.equal(store.revoke(upload), true);
  assert.equal(store.revoke(upload), false);
  assert.throws(() => peer.fetch(upload, handle), { code: "revoked" });
  sender.nowMs = 200;
  assert.throws(() => store.check(permit), { code: "expired" });
});

for (const beforeCommit of [false, true]) {
  test("F17 interrupt the receiver " + (beforeCommit ? "during staging" : "after upload") + " without resending", async t => {
    const { store, grant, target, origin, file, right, reader, sender } = setup(t);
    const permit = grant("upload");
    const inbox = target(permit);
    const record = join(right, "received.jsonl");
    let sends = 0;
    const port = {
      inspect: inbox.inspect,
      async accept(ticket, body) {
        sends++;
        const processChild = fork(new URL("./artifact-transfer.mjs", import.meta.url), [], {
          env: {}, execArgv: [], timeout: 5000,
        });
        const exit = once(processChild, "exit");
        processChild.send({ file, record, authority: reader, grant: ticket, payload: [...body], beforeCommit });
        assert.deepEqual(await exit, [null, "SIGKILL"]);
        throw new Error("Lost connection");
      },
    };
    assert.deepEqual(await store.deliver(permit, port), { status: "unknown" });
    const reread = await origin().deliver(permit, port);
    assert.equal(sends, 1);
    if (beforeCommit) {
      assert.equal(reread.status, "unknown");
      assert.equal(inbox.inspect(permit), undefined);
      assert.equal(existsSync(record), false);
      assert.throws(() => store.retryUnsent(permit), { code: "unverified" });
      sender.verifyNonexecution = transfer => transfer.id === permit.id &&
        !existsSync(record) && inbox.inspect(transfer) === undefined;
      assert.equal(store.retryUnsent(permit), true);
      assert.equal(store.retryUnsent(permit), false);
      assert.equal((await store.deliver(permit, inbox)).status, "accepted");
    } else {
      assert.equal(reread.status, "accepted");
      assert.deepEqual(inbox.fetch(permit, reread.receipt.handle), data);
      assert.equal(inbox.accept(permit, data).handle, reread.receipt.handle);
      assert.deepEqual(await origin().deliver(permit, port), reread);
      assert.equal(sends, 1);
      const lines = readFileSync(record, "utf8").trim().split("\n").map(line => JSON.parse(line));
      assert.deepEqual(lines.map(row => row.id), [permit.id]);
      assert.notEqual(lines[0].pid, process.pid);
      t.diagnostic(JSON.stringify({ receipts: lines, sha256: reread.receipt.sha256 }));
    }
  });
}

test("Crossed and altered receipts cannot acknowledge an upload", async t => {
  const { store, grant, target } = setup(t);
  const original = grant("upload");
  const other = grant("bytes");
  const inbox = target(original);
  const crossed = target(other).accept(other, data);
  const receipt = await store.deliver(original, { accept: () => crossed, inspect: () => crossed });
  assert.equal(receipt.status, "unknown");
  assert.equal(inbox.inspect(original), undefined);
  const real = inbox.accept(original, data);
  for (const changes of [{ size: 1 }, { binding: "changed" }, { sha256: "changed" }, { file: "bad" }]) {
    const result = await store.deliver(original, { accept: () => assert.fail(), inspect: () => ({ ...real, ...changes }) });
    assert.equal(result.status, "unknown");
  }
  assert.deepEqual(await store.deliver(original, inbox), { status: "accepted", receipt: real });
});

test("A transport returning a syntactically valid receipt without a durable readback stays unknown", async t => {
  const { store, grant, target } = setup(t);
  const permit = grant("upload");
  const receiver = target(permit);
  const result = await store.deliver(permit, {
    accept: receiver.accept,
    inspect: () => undefined,
  });
  assert.equal(result.status, "unknown");
  assert.throws(() => store.retryUnsent(permit), { code: "unverified" });
  const recovered = await store.deliver(permit, receiver);
  assert.equal(recovered.status, "accepted");
  assert.equal(store.retryUnsent(permit), false);
});

test("A refused report rolls back a staged reference and cannot leak an upload", async t => {
  const { store, local, grant, target } = setup(t);
  local.exec("BEGIN IMMEDIATE");
  const permit = grant("upload");
  const receiver = target(permit);
  await assert.rejects(store.deliver(permit, receiver), { code: "uncommitted" });
  local.exec("ROLLBACK");
  assert.throws(() => store.check(permit));
  assert.throws(() => receiver.inspect(permit));
});

test("Replacing a temporary attachment with another file preserves the replacement", async t => {
  const { store, grant, target, dir } = setup(t);
  const permit = grant("file");
  const receiver = target(permit);
  assert.equal((await store.deliver(permit, receiver)).status, "accepted");
  const { renameSync } = await import("node:fs");
  const name = join(dir, "new");
  writeFileSync(name, "other");
  let replacement;
  await assert.rejects(receiver.use(permit, ({ file }) => {
    replacement = file;
    renameSync(name, replacement);
  }), { code: "stale" });
  assert.equal(readFileSync(replacement, "utf8"), "other");
});
