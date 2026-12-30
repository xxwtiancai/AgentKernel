import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { discoverAndLoadExtensions } from "@earendil-works/pi-coding-agent";

const patch = (path, change) => [
  `diff --git a/${path} b/${path}`,
  `--- a/${path}`,
  `+++ b/${path}`,
  "@@ -8,2 +8,2 @@",
  " context",
  "-test.only('old')",
  `+${change}`,
  "",
].join("\n");

test("Pi loads the local extension and dispatches a single-slot patch review", { timeout: 30000 }, async t => {
  // Keep the project under the consumer's node_modules resolution path.
  const root = await mkdtemp(join(import.meta.dirname, "pi-fixture-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const a = join(root, "a");
  const b = join(root, "b");
  const extensions = join(a, ".pi", "extensions");
  await mkdir(extensions, { recursive: true });
  await mkdir(b);
  await copyFile(new URL("ak-review.ts", import.meta.url), join(extensions, "ak-review.ts"));

  const loaded = await discoverAndLoadExtensions([], a, join(root, "agent"));
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.extensions.length, 1);
  const command = loaded.extensions[0].commands.get("ak-review");
  assert.ok(command);

  // The Pi loader and handler are real. Only the three command-context inputs are scripted.
  async function invoke(cwd, args, trusted = true) {
    const messages = [];
    await command.handler(args, {
      cwd,
      isProjectTrusted: () => trusted,
      ui: { notify(text, level) { messages.push({ text, level }); } },
    });
    assert.equal(messages.length, 1);
    return messages[0];
  }

  await writeFile(join(a, "change.diff"), patch("src/export.ts", "return 42;"));
  await writeFile(join(b, "change.diff"), patch("src/auth.ts", "<<<<<<< branch") +
    patch("tests/auth.test.ts", "test.only('private fixture')"));

  await t.test("two concurrent invocations use their own cwd and never echo added source", async () => {
    const [left, right] = await Promise.all([invoke(a, "change.diff"), invoke(b, "change.diff")]);
    assert.equal(left.level, "info");
    assert.match(left.text, /text files 1, no test paths/);
    assert.match(left.text, /No added conflict markers or focused tests/);
    assert.equal(right.level, "info");
    assert.match(right.text, /text files 2, test paths 1/);
    assert.match(right.text, /src\/auth\.ts:9 conflict marker/);
    assert.match(right.text, /tests\/auth\.test\.ts:9 focused test/);
    assert.doesNotMatch(right.text, /private fixture|return 42/);
  });

  await t.test("untrusted workspaces are refused before parsing", async () => {
    const result = await invoke(a, "change.diff", false);
    assert.equal(result.level, "warning");
    assert.match(result.text, /trusted project/);
  });

  await t.test("invalid paths, symlinks and oversized patches are refused", async () => {
    await symlink(join(b, "change.diff"), join(a, "other.diff"));
    await writeFile(join(a, "large.patch"), "x".repeat(256 * 1024 + 1));
    for (const input of ["", "../b/change.diff", "other.diff", "large.patch", "missing.diff", "file.ts"]) {
      assert.equal((await invoke(a, input)).level, "error", input);
    }
  });

  await t.test("plain text is not reported as a clean review", async () => {
    await writeFile(join(a, "empty.diff"), "No patch here");
    assert.equal((await invoke(a, "empty.diff")).level, "warning");
  });
});
