import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createTeam, session } from "agentkernel-scheduler/v2";
import { clientProfile, createCliSession, readCliResult } from "agentkernel-scheduler/clients";

function fixture(t, client) {
  const root = mkdtempSync(join(tmpdir(), "ak-oneshot-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = clientProfile(client);
  const config = { client, id: "review", root, binary: process.execPath, model: "review-1",
    endpoint: "http://127.0.0.1:12001" + (client === "gemini" ? "" : "/v1"),
    instruction: "Verify the receipt." };
  const context = { rootTaskId: "r", taskId: "t", attemptId: "a", grant: "g", sessionId: "review",
    scope: "s", signal: new AbortController().signal, notes: [], progress() {} };
  return { config, profile, context, files: () => readdirSync(root) };
}

for (const client of ["pi", "opencode", "gemini"]) {
  test("M10.1 " + client + " rejects unsupported requests before writing a profile", async t => {
    const { config, profile, context, files } = fixture(t, client);
    assert.equal(profile.client, client);
    assert.equal(profile.turns, 1);
    assert.equal(profile.tools, false);
    assert.ok(Object.isFrozen(profile));
    for (const change of [{ tools: true }, { resume: "old" }, { model: "-flag" }, { client: "other" },
      { endpoint: "http://127.0.0.1:12001/v1?redirect=1" }, { timeoutMs: NaN },
      { endpoint: "https://example.org" }, { binary: "relative" }, { instruction: "" }]) {
      assert.throws(() => createCliSession({ ...config, ...change }));
    }
    const session = createCliSession(config);
    for (const bad of ["--version", "/run", "@workspace", "see @file", "", "\ud800"]) {
      await assert.rejects(session.run(bad, context));
    }
    for (const patch of [{ sessionId: "other" }, { grant: "" }, { notes: ["appended"] }, { question: {} }]) {
      await assert.rejects(session.run("Compute the total.", { ...context, ...patch }));
    }
    await assert.rejects(session.run("Compute the total.", { ...context, signal: AbortSignal.abort() }));
    assert.deepEqual(files(), []);
    await session.close();
    await assert.rejects(session.run("Compute the total.", context), { code: "failed", reason: "closed" });
  });
  test("M10.3 " + client + " checks the actual executable and fences a second turn", async t => {
    const { config, context, files } = fixture(t, client);
    const launches = [];
    const session = createCliSession({ ...config, observe: info => launches.push(info) });
    const query = "Count the rows.";
    const first = session.run(query, context);
    const replay = session.run(query, context);
    await Promise.all([first, replay].map(reply => assert.rejects(reply, { code: "failed", reason: "unsupported" })));
    assert.equal(launches.filter(info => info.phase === "version").length, 1);
    assert.equal(launches.some(info => info.phase === "launched"), false);
    await assert.rejects(session.run(query, { ...context, grant: "other" }), { code: "failed", reason: "unsupported" });
    await assert.rejects(session.run("different", context), { code: "failed", reason: "conflict" });
    assert.deepEqual(files(), []);
    await session.close();
  });
}
test("M10.5 a terminal event cannot upgrade an unknown Pi extension into success", () => {
  const options = { client: "pi", model: "review-1", instruction: "Verify the receipt." };
  const rows = [{ type: "session", id: "client" },
    { type: "message_end", message: { role: "user", content: "Review" } },
    { type: "message_end", message: { role: "assistant", content: "Accepted", stopReason: "stop",
      model: options.model, provider: "ollama" } }, { type: "agent_end" }, { type: "agent_settled", aborted: false }];
  assert.equal(readCliResult(options, rows, "Review").text, "Accepted");
  assert.throws(() => readCliResult(options, [rows[0], { type: "custom_operation" }, ...rows.slice(1)], "Review"));
  for (const type of ["custom_operation", "error", "toolcall_start"]) {
    const extra = { type: "message_update", assistantMessageEvent: { type } };
    assert.throws(() => readCliResult(options, [rows[0], extra, ...rows.slice(1)], "Review"));
  }
  assert.throws(() => clientProfile("constructor"));
});

test("M10.1 refusals before model launch release the only team slot", { timeout: 8000 }, async t => {
  const { config } = fixture(t, "pi");
  const cli = createCliSession(config);
  const team = createTeam({ agents: { review: session(cli), double: x => x * 2 }, concurrency: 1 });
  for (const input of ["--version", "Compute the total.", "Another turn."]) {
    const refused = await team.delegate({ to: "review", input });
    await assert.rejects(refused.result(), error => error.code === "failed" &&
      error.taskId === refused.id && error.cause?.code === "failed" && error.cause.reason === "unsupported");
    assert.equal(team.inspect(refused.id).status, "failed");
    assert.equal(await (await team.delegate({ to: "double", input: 23 })).result(), 46);
  }
  team.close();
  await cli.close();
});

test("M10.2 close can release inherited output pipes after the launcher exits", { timeout: 7000 }, async t => {
  const { config, context } = fixture(t, "gemini");
  const binary = join(config.root, "hold");
  // A failing version probe. No client reply or collaboration credit is derived from this process.
  writeFileSync(binary, "#!/bin/sh\n/usr/bin/sleep 3 &\nexit 1\n", { mode: 0o700 });
  const cli = createCliSession({ ...config, binary, timeoutMs: 300 });
  const start = performance.now();
  await assert.rejects(cli.run("Check the status.", context), { code: "uncertain" });
  await cli.close();
  assert.ok(performance.now() - start < 2200);
});
