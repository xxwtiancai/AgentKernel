import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { seed, implement, edit, review, addRegression, revise, confirm, grade } from "./export/index.mjs";

export async function runExport({ home, out, row, create, codex, claude, exchange, save }) {
  const workspaceId = "wks_0123456789abcdef";
  await create("codex", codex, workspaceId);
  const dir = join(home, "workspaces", workspaceId);
  assert.equal(realpathSync(dir), dir);
  const git = (...args) => execFileSync("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", ...args],
    { cwd: dir, env: { HOME: home, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" }, encoding: "utf8", timeout: 5000 });
  const source = () => readFileSync(join(dir, "export.mjs"));
  row.initial = seed(dir);
  assert.equal(existsSync(join(dir, ".git")), false);
  git("init", "--quiet");
  git("add", "--", "export.mjs", "public.test.mjs");
  row.tree = git("write-tree").trim();
  const copy = name => copyFileSync(join(dir, name), join(out, name));
  row.turns = [];
  async function receive(name, agent, prompt, apply) {
    const observed = await exchange(name, agent, prompt, source(), row.turns.at(-1)?.task);
    row.phase = "apply-" + name;
    const { reply, ...metadata } = observed;
    row.turns.push(metadata);
    save();
    let result;
    try {
      result = apply(dir, reply);
    } catch (error) {
      // This isolated fixture contains synthetic data only. Preserve bounded
      // invalid edits as JSON data, outside the executable repository.
      row.rejected = { name, reason: error.name, stage: error.stack?.split("\n")
        .map(line => line.match(/(source|index|judge)\.mjs:\d+:\d+/)?.[0]).find(Boolean) };
      if (typeof reply === "string" && reply.length <= 2048) row.rejected.reply = reply;
      save();
      throw error;
    }
    metadata.reply = reply;
    save();
    return result;
  }
  const proposal = await receive("implement", codex, implement(dir), edit);
  copy("export.mjs");
  await create("claude", claude, "wks_fedcba9876543210");
  row.review = await receive("review", claude, review(dir), addRegression);
  assert.equal(row.review.proposal, proposal);
  copy("proposal.mjs");
  copy("regression.json");
  row.revision = await receive("revise", codex, revise(dir), edit);
  copy("export.mjs");
  copy("public.test.mjs");
  git("add", "--intent-to-add", "--", "regression.json");
  const diff = git("diff", "--no-ext-diff", "--no-textconv", "--", "export.mjs", "regression.json");
  assert.ok(diff.includes("diff --git a/export.mjs") && diff.includes("diff --git a/regression.json"));
  writeFileSync(join(out, "change.patch"), diff);
  row.grade = await receive("confirm", claude, confirm(dir), grade);
  row.phase = "grade";
  save();
  assert.equal(row.grade.initial, row.initial);
  assert.equal(row.grade.final, row.revision);
  assert.equal(row.grade.passed, true);
}
