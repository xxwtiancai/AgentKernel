import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openFlows } from "agentkernel-scheduler/sqlite";
import { openWorkspaces } from "agentkernel-scheduler/workspace";
import { actor, git, scope, target } from "./fixture.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const role = process.argv[2];
const input = role === "edit" ? (await once(process, "message"))[0] : JSON.parse(readFileSync(0, "utf8"));
function record(phase, detail) {
  appendFileSync(input.journal, JSON.stringify({ phase, pid: process.pid, ...detail }) + "\n", { flush: true });
}

function workerTicket(identity) {
  const db = new DatabaseSync(input.file);
  db.exec("PRAGMA busy_timeout=5000");
  const flows = openFlows(db, scope);
  const ticket = flows.claim(input.step, identity);
  assert.ok(ticket);
  return { flows, ticket, db };
}

if (role === "edit") {
  const { step, directory } = input;
  const editor = actor("author", step.item);
  const { flows, ticket, db } = workerTicket(editor);
  const command = once(process, "message");
  process.send({ pid: process.pid, item: step.item });
  assert.equal((await command)[0], "edit");
  const compare = step.visit === 1 ? "<=" : "<";
  const algorithm = step.item === "linear"
    ? "ready.reduce((a,b) => !a || b.order " + compare + " a.order ? b : a, null)"
    : "ready.sort((a,b) => a.order - b.order)[0] ?? null";
  writeFileSync(join(directory, "queue.mjs"),
    "export function first(jobs) { const ready = jobs.filter(job => job.ready); return " + algorithm + "; }\n");
  git(directory, "add", "queue.mjs");
  git(directory, "commit", "-qm", "Choose the earliest ready job with " + step.item);
  const revision = git(directory, "rev-parse", "HEAD");
  record("edit:" + step.item, { revision, visit: step.visit });
  assert.equal(flows.complete(ticket, { ending: { outcome: "ready" }, output: { revision } }, editor), "applied");
  db.close();
  process.disconnect();
} else if (role === "review") {
  const job = (id, order, ready = true) => ({ id, order, ready });
  const checks = [
    ["empty", [], null],
    ["skip", [job("a", 1, false), job("b", 2)], "b"],
    ["stable", [job("z", 1), job("a", 1)], "z"],
    ["numeric", [job("a", 11), job("b", 2), job("c", 0, false)], "b"],
  ];
  const findings = {};
  for (const [name, candidate] of Object.entries(input.proposals)) {
    const source = git(input.repository, "show", candidate.revision + ":queue.mjs");
    const { first } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
    findings[name] = checks.filter(([, jobs, expected]) =>
      (first(Object.freeze(jobs))?.id ?? null) !== expected).map(([name]) => name);
  }
  record("review", { revisions: Object.values(input.proposals).map(p => p.revision), findings });
  process.stdout.write(JSON.stringify(findings));
} else if (role === "approval") {
  const authority = { ...actor("ci-approver"), human: true };
  const { flows, ticket, db } = workerTicket(authority);
  const selected = flows.read(ticket.step.run).outputs.review.review.linear;
  assert.equal(selected.version, input.version);
  assert.equal(selected.target, target);
  const grant = { id: "ci-role-decision", actor: authority.principal, owner: "linear", allowed: true,
    operation: "apply", target, version: selected.version, expiresAtMs: Date.now() + 120000 };
  flows.complete(ticket, { ending: { outcome: "approved" }, output: grant }, authority);
  record("ci-approval", { version: grant.version, actor: grant.actor });
  db.close();
} else if (role === "publish") {
  const publisher = actor("publisher");
  const { flows, ticket, db } = workerTicket(publisher);
  const { outputs } = flows.read(ticket.step.run);
  const grant = outputs.approval.approval;
  const selected = outputs.review.review[grant.owner];
  const spaces = openWorkspaces({ repository: input.repository, root: input.root });
  const receipt = spaces.apply(input.space, selected, grant);
  record("publish", { revision: receipt.revision, approval: receipt.decision });
  if (input.trial !== "control") process.kill(process.pid, "SIGKILL");
  assert.equal(flows.complete(ticket, { ending: { outcome: "applied" }, output: receipt }, publisher), "applied");
  spaces.close();
  db.close();
} else if (role === "status") {
  assert.equal(git(input.repository, "rev-parse", input.receipt.target), input.receipt.revision);
  writeFileSync(input.file, JSON.stringify(input.write), { flag: "wx", flush: true });
} else {
  throw new Error("Unknown delivery role");
}
