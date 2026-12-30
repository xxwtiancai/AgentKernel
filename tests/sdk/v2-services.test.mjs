import assert from "node:assert/strict";
import { request } from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createServices } from "agentkernel-scheduler/services";

const module = fileURLToPath(new URL("./fixtures/service-http.mjs", import.meta.url));
const spec = (key, ...args) => ({ key, module, args });

function client(port, path = "/", method = "GET") {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, agent: false,
      signal: AbortSignal.timeout(3000) }, response => {
      let body = "";
      response.on("data", part => { body += part; });
      response.on("end", () => resolve(body && JSON.parse(body)));
    });
    req.on("error", reject);
    req.end();
  });
}

function supervisor(t, options) {
  const services = createServices({ graceMs: 1000, ...options });
  t.after(async () => {
    for (const owner of ["A", "B", "C"]) await services.closeOwner(owner);
  });
  return services;
}

test("M09.2 a concurrent retry observes one process and its own endpoint", async t => {
  const services = supervisor(t);
  const input = spec("preview");
  await assert.rejects(services.borrow("A", input), TypeError);
  await assert.rejects(services.start("A", { key: "preview", port: 80, instance: "xyz" }), TypeError);
  await assert.rejects(services.start("A", spec("preview", "\0")), TypeError);
  const pending = services.start("A", input);
  assert.equal(services.inspect("preview").phase, "starting");
  const [first, second] = await Promise.all([pending, services.start("A", input)]);
  assert.equal(first.phase, "ready");
  assert.deepEqual(second, first);
  assert.deepEqual(await client(first.port), { writes: 0, pid: first.pid, instance: first.instance });
  await assert.rejects(services.start("A", spec("preview", "changed")));
  await assert.rejects(services.start("B", input));
  await assert.rejects(services.release("B", first));
  await assert.rejects(services.release("A", { ...first, instance: "another" }));
  assert.equal((await services.probe("A", first)).phase, "ready");
  assert.equal((await client(first.port, "/", "POST")).writes, 1);
  const [once, twice] = await Promise.all([services.release("A", first), services.release("A", first)]);
  assert.deepEqual(once, twice);
  assert.equal(once.phase, "stopped");
  assert.equal(once.containment, "unverified");
  assert.equal(once.cleanup, "unknown");
  assert.equal(once.risk, "tree");
  assert.equal(once.exit.code, 0);
  await assert.rejects(client(first.port), { code: "ECONNREFUSED" });
  assert.deepEqual(await services.release("A", first), once);
  await assert.rejects(services.start("A", input));
});

test("M09.5 cancelling A leaves B's writes, a borrowed endpoint and an explicit recipient intact", async t => {
  const outside = supervisor(t), services = supervisor(t);
  const original = await outside.start("C", spec("original"));
  const borrowed = await services.borrow("A", { key: "ref", port: original.port, instance: original.instance });
  assert.equal(borrowed.ownership, "borrowed");
  assert.equal(borrowed.containment, "external");
  assert.equal(borrowed.phase, "ready");
  const a = await services.start("A", spec("temporary"));
  const b = await services.start("B", spec("writer"));
  const shared = await services.start("A", spec("shared"));
  const retained = await services.start("A", spec("retained"));
  assert.throws(() => services.retain("A", retained, ""));
  assert.equal(services.retain("A", retained, "C").ownership, "retained");
  assert.throws(() => services.share("C", retained, "A"));
  assert.equal(services.share("A", shared, "B").ownership, "shared");
  assert.throws(() => services.retain("A", shared, "C"));
  await assert.rejects(services.release("A", retained));
  assert.equal((await client(b.port, "/", "POST")).writes, 1);
  await services.closeOwner("A");
  await assert.rejects(services.start("A", spec("revived")));
  await assert.rejects(client(a.port), { code: "ECONNREFUSED" });
  assert.equal(services.inspect("ref").cleanup, "preserved");
  assert.deepEqual(services.inspect("shared").owners, ["B"]);
  assert.deepEqual(services.inspect("retained").owners, ["C"]);
  assert.equal((await client(b.port, "/", "POST")).writes, 2);
  for (const item of [shared, retained, original]) {
    assert.equal((await client(item.port, "/", "POST")).writes, 1);
  }
  await services.closeOwner("B");
  await assert.rejects(client(shared.port), { code: "ECONNREFUSED" });
  assert.equal((await client(retained.port)).writes, 1);
  assert.equal((await client(original.port)).writes, 1);
});

test("F07 an occupied port or a mismatched response never proves readiness or clean shutdown", async t => {
  const services = supervisor(t);
  const owner = await services.start("B", spec("already"));
  const refused = await services.start("A", spec("occupied", "listen", String(owner.port)));
  assert.equal(refused.cleanup, "unknown");
  assert.notEqual(refused.phase, "ready");
  const wrong = await services.start("A", spec("wrong", "wrong"));
  assert.equal(wrong.cleanup, "unknown");
  assert.notEqual(wrong.phase, "ready");
  const stale = await services.borrow("A", { key: "stale", port: owner.port, instance: "prior" });
  assert.notEqual(stale.phase, "ready");
  await services.closeOwner("A");
  assert.equal((await client(owner.port)).pid, owner.pid);
  await assert.rejects(client(wrong.port), { code: "ECONNREFUSED" });
});

test("F17 direct process exit cannot certify a detached writer's cleanup", async t => {
  const services = supervisor(t);
  const root = await services.start("A", spec("hook", "detached"));
  assert.equal(root.phase, "ready");
  t.after(() => client(root.port, "/close"));
  assert.notEqual((await client(root.port)).pid, root.pid);
  const report = await services.release("A", root);
  assert.equal(report.exit.code, 0);
  assert.equal(report.cleanup, "unknown");
  assert.equal(report.risk, "endpoint");
  assert.equal((await client(root.port, "/", "POST")).writes, 1);
});

test("F17 a different port can keep accepting detached writes after a clean direct shutdown", async t => {
  const services = supervisor(t);
  const root = await services.start("A", spec("split", "split"));
  assert.equal(root.phase, "ready");
  const { hookPort } = await client(root.port);
  t.after(() => client(hookPort, "/close"));
  assert.notEqual(root.port, hookPort);
  assert.notEqual((await client(hookPort)).pid, root.pid);
  assert.equal((await client(hookPort, "/", "POST")).writes, 1);
  const report = await services.release("A", root);
  assert.equal(report.exit.code, 0);
  assert.equal(report.phase, "stopped");
  await assert.rejects(client(root.port), { code: "ECONNREFUSED" });
  assert.equal((await client(hookPort, "/", "POST")).writes, 2);
  assert.equal(report.cleanup, "unknown");
  assert.equal(report.risk, "tree");
});

test("M09.5 restricted trusted services must demonstrate child creation is denied", async t => {
  assert.throws(() => createServices({ restrictChildren: "yes" }), TypeError);
  if (process.versions.node.startsWith("24.")) assert.ok(process.allowedNodeEnvironmentFlags.has("--permission"));
  if (!process.allowedNodeEnvironmentFlags.has("--permission")) {
    assert.throws(() => createServices({ restrictChildren: true }), RangeError);
    return;
  }
  const services = supervisor(t, { restrictChildren: true });
  const root = await services.start("A", spec("guard", "restricted"));
  assert.equal(root.phase, "ready");
  assert.equal((await client(root.port)).spawnError, "ERR_ACCESS_DENIED");
  const report = await services.release("A", root);
  assert.equal(report.containment, "node");
  assert.equal(report.cleanup, "released");
  assert.equal(report.exit.code, 0);
  assert.equal(report.risk, null);
  await assert.rejects(client(root.port), { code: "ECONNREFUSED" });
});

test("M09.5 owner close replays return independent reports, including nested observations", async t => {
  const services = supervisor(t);
  const root = await services.start("A", spec("repeat"));
  const shared = await services.start("A", spec("other"));
  services.share("A", shared, "B");
  const [first, second] = await Promise.all([services.closeOwner("A"), services.closeOwner("A")]);
  const snapshot = structuredClone(first);
  assert.equal(first.length, 2);
  first[0].exit.code = 99;
  first.pop().owners.pop();
  assert.deepEqual(second, snapshot);
  second.pop();
  assert.deepEqual(await services.closeOwner("A"), snapshot);
  assert.equal(services.inspect(root.key).exit.code, 0);
  assert.deepEqual(services.inspect(shared.key).owners, ["B"]);
});

test("M09.2 losing IPC never implies release and a missing stop receipt stays unknown", async t => {
  const services = supervisor(t);
  const child = await services.start("A", spec("silent", "silent"));
  assert.equal(child.phase, "ready");
  await client(child.port, "/lose");
  assert.notEqual((await services.probe("A", child)).phase, "ready");
  assert.equal((await client(child.port)).pid, child.pid);
  const report = await services.release("A", child);
  assert.equal(report.cleanup, "unknown");
  assert.ok(report.exit);
  await assert.rejects(client(child.port), { code: "ECONNREFUSED" });
});

test("M09.5 cancellation while starting cannot let a late readiness observation revive the process", async t => {
  const services = supervisor(t);
  const starting = services.start("A", spec("early"));
  const stopping = services.closeOwner("A");
  await Promise.all([starting, stopping]);
  const report = services.inspect("early");
  assert.notEqual(report.phase, "ready");
  assert.ok(report.exit);
  assert.deepEqual(await services.closeOwner("A"), [report]);
});
