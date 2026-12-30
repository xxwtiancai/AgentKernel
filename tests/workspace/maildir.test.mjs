import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { scanMaildir } from "agentkernel-scheduler/maildir";

const from = "accounting", to = "review";
const item = { id: "order", from, to, body: "7 x 125" };
const wire = (row = item) => JSON.stringify({ version: 1, ...row }) + "\n";
const text = file => readFileSync(file, "utf8");
const counts = (appended = 0, duplicate = 0, quarantined = 0, pending = 0) =>
  ({ appended, duplicate, quarantined, pending });

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "ak-maildir-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const queue = join(root, "queue", from, to);
  const quarantine = join(root, "quarantine", from, to);
  const inbox = join(root, "inbox", to, from);
  const create = path => mkdirSync(path, { recursive: true, mode: 0o700 });
  create(queue);
  create(quarantine);
  const send = (bytes, name = "02.json") =>
    writeFileSync(join(queue, name), bytes, { flag: "wx", mode: 0o600 });
  return { root, queue, quarantine, inbox, send, online: () => create(inbox),
    scan: hook => scanMaildir(root, from, to, hook) };
}

test("P59.C damaged files keep their bytes offline while valid records arrive in filename order", t => {
  const { inbox, quarantine, send, scan, online } = setup(t);
  const note = { id: "currency", from, to, text: "计价单位为分" };
  const bad = [
    Buffer.from([0xff, 0xfe]), Buffer.from("{"), Buffer.alloc(1048577, 0x51),
    Buffer.from(wire({ ...item, from: "untrusted" })), Buffer.from(wire({ ...item, to: "different" })),
    Buffer.from(wire({ ...item, version: 2 })), Buffer.from(wire({ ...item, id: "../order" })),
    Buffer.from(wire({ ...item, replyTo: "a/b" })), Buffer.from(wire({ ...item, text: "ambiguous" })),
    Buffer.from('{"from":"other",' + wire().slice(1)), Buffer.from(wire({ ...item, body: "\ud800" })),
  ];
  send(wire());
  send(JSON.stringify(note), "01.json");
  bad.forEach((bytes, i) => send(bytes, "bad-" + i + ".json"));
  assert.deepEqual(scan(assert.fail), counts(0, 0, bad.length, 2));
  for (const [i, bytes] of bad.entries()) assert.deepEqual(readFileSync(join(quarantine, "bad-" + i + ".json")), bytes);
  online();
  const events = [];
  assert.deepEqual(scan(message => events.push(message)), counts(2));
  assert.deepEqual(events, [{ id: note.id, from, to, body: note.text }, item]);
  assert.equal(text(join(inbox, "order.json")), JSON.stringify(item) + "\n");
  assert.equal(lstatSync(join(inbox, "order.json")).mode & 0o777, 0o600);
  assert.deepEqual(scan(assert.fail), counts());
});

test("P59.R repeated IDs preserve the accepted inode and preserve every conflicting file", t => {
  const { inbox, queue, quarantine, send, scan, online } = setup(t);
  online();
  send(wire());
  scan();
  const file = join(inbox, "order.json");
  const initial = lstatSync(file, { bigint: true });
  send(wire());
  assert.deepEqual(scan(assert.fail), counts(0, 1));
  const records = ["one", "two"].map(body => wire({ ...item, body }));
  for (const value of records) {
    send(value);
    assert.deepEqual(scan(assert.fail), counts(0, 0, 1));
  }
  assert.deepEqual(readdirSync(quarantine).map(name => text(join(quarantine, name))).sort(), records.sort());
  assert.deepEqual(readdirSync(queue), []);
  const final = lstatSync(file, { bigint: true });
  assert.deepEqual([final.ino, final.mtimeNs], [initial.ino, initial.mtimeNs]);
  assert.equal(text(file), JSON.stringify(item) + "\n");
});

test("P59.R a process dies after delivery and a new process observes a duplicate only", t => {
  const { root, inbox, queue, send, scan, online } = setup(t);
  online();
  const reply = { ...item, id: "receipt", replyTo: "order", body: "875" };
  send(wire(reply));
  const processFile = fileURLToPath(new URL("./maildir-child.mjs", import.meta.url));
  const child = spawnSync(process.execPath, [processFile, root, from, to], { timeout: 5000 });
  assert.equal(child.signal, "SIGKILL", child.stderr?.toString());
  assert.equal(text(join(queue, "02.json")), wire(reply));
  const accepted = join(inbox, "receipt.json");
  const inode = lstatSync(accepted).ino;
  assert.deepEqual(scan(assert.fail), counts(0, 1));
  assert.equal(lstatSync(accepted).ino, inode);
  assert.equal(text(accepted), JSON.stringify(reply) + "\n");
  assert.deepEqual(readdirSync(queue), []);
});

test("P59 a changed source after append never authorizes deleting its replacement", t => {
  const { queue, send, scan, online } = setup(t);
  online();
  send(wire());
  const replacement = wire({ ...item, id: "second" });
  assert.throws(() => scan(() => {
    renameSync(join(queue, "02.json"), join(queue, "first.done"));
    send(replacement);
  }), { code: "stale" });
  assert.equal(text(join(queue, "02.json")), replacement);
  assert.deepEqual(scan(), counts(1));
});

test("P59 authority stays on the exact route and regular files", t => {
  const { root, inbox, queue, send, scan, online } = setup(t);
  for (const invalid of ["", ".", "..", "../escape", "/tmp", "other/a", "other\\b"]) {
    assert.throws(() => scanMaildir(root, invalid, to), { code: "invalid" });
    assert.throws(() => scanMaildir(root, from, invalid), { code: "invalid" });
  }
  online();
  const secret = join(root, "outside");
  const file = join(queue, "02.json");
  writeFileSync(secret, wire(), { mode: 0o600 });
  symlinkSync(secret, file);
  assert.throws(() => scan(assert.fail), { code: "unsafe" });
  unlinkSync(file);
  linkSync(secret, file);
  assert.throws(() => scan(assert.fail), { code: "unsafe" });
  unlinkSync(file);
  send(wire());
  symlinkSync(secret, join(inbox, "order.json"));
  assert.throws(() => scan(assert.fail), { code: "unsafe" });
  renameSync(inbox, inbox + ".saved");
  symlinkSync(inbox + ".saved", inbox);
  assert.throws(() => scan(assert.fail), { code: "unsafe" });
  assert.equal(text(secret), wire());
  assert.equal(text(file), wire());
});

test("P59 the scanner preserves an in-place queue edit and an interrupted quarantine link", t => {
  const { send, scan, online, queue, quarantine } = setup(t);
  online();
  send(wire());
  const file = join(queue, "02.json");
  const replacement = wire({ ...item, body: "same-id replacement" });
  assert.throws(() => scan(() => writeFileSync(file, replacement)), { code: "stale" });
  assert.equal(text(file), replacement);
  linkSync(file, join(quarantine, "02.json"));
  assert.deepEqual(scan(assert.fail), counts(0, 0, 1));
  assert.equal(text(join(quarantine, "02.json")), replacement);
  assert.deepEqual(readdirSync(queue), []);
});

test("P59 a dropped observer receipt preserves the input for reconciliation", t => {
  const { send, scan, online, queue, inbox } = setup(t);
  online();
  send(wire());
  assert.throws(() => scan(() => { throw new Error("lost"); }), /lost/);
  assert.equal(text(join(queue, "02.json")), wire());
  assert.equal(text(join(inbox, "order.json")), JSON.stringify(item) + "\n");
  assert.deepEqual(scan(assert.fail), counts(0, 1));
});

test("P59 a fractional version cannot round to an accepted retry or a new delivery", t => {
  const { send, scan, online, inbox, quarantine } = setup(t);
  online();
  send(wire());
  assert.deepEqual(scan(), counts(1));
  const existing = lstatSync(join(inbox, "order.json")).ino;
  const malformed = wire().replace('"version":1', '"version":1.0000000000000001');
  const fresh = malformed.replace('"order"', '"new"');
  send(malformed, "01.json");
  send(fresh, "02.json");
  send(wire({ ...item, id: "next", body: 'literal "version":1.0000000000000001' }), "03.json");
  const arrived = [];
  assert.deepEqual(scan(message => arrived.push(message.id)), counts(1, 0, 2));
  assert.deepEqual(arrived, ["next"]);
  assert.equal(lstatSync(join(inbox, "order.json")).ino, existing);
  assert.equal(text(join(quarantine, "01.json")), malformed);
  assert.equal(text(join(quarantine, "02.json")), fresh);
  assert.deepEqual(readdirSync(inbox).sort(), ["next.json", "order.json"]);
});

test("P59 malformed Linux filenames cannot consume a valid lookalike or block later mail", t => {
  const { send, scan, online, inbox, queue, quarantine } = setup(t);
  online();
  const name = Buffer.concat([Buffer.from("00-"), Buffer.from([0xff]), Buffer.from(".json")]);
  const path = dir => Buffer.concat([Buffer.from(dir + "/"), name]);
  const bytes = Buffer.from(wire({ ...item, id: "unsafe" }));
  writeFileSync(path(queue), bytes, { mode: 0o600 });
  send(wire({ ...item, id: "valid" }), "00-\ufffd.json");
  send(wire({ ...item, id: "later" }), "01.json");
  send("untouched", "other.txt");
  mkdirSync(join(queue, "00-folder.json"), { mode: 0o700 });
  const arrived = [];
  assert.deepEqual(scan(message => arrived.push(message.id)), counts(2, 0, 1));
  assert.deepEqual(arrived, ["valid", "later"]);
  assert.deepEqual(readFileSync(path(quarantine)), bytes);
  assert.deepEqual(readdirSync(quarantine, { encoding: "buffer" }), [name]);
  assert.deepEqual(readdirSync(inbox).sort(), ["later.json", "valid.json"]);
  assert.deepEqual(readdirSync(queue).sort(), ["00-folder.json", "other.txt"]);
  assert.equal(text(join(queue, "other.txt")), "untouched");
  assert.deepEqual(readdirSync(join(queue, "00-folder.json")), []);
  assert.deepEqual(scan(assert.fail), counts());
});
