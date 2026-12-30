/** @import { GitHubSnapshot, GitHubInbox, GitHubOptions } from "../agentkernel/github.js" */
/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { BoardEvent } from "../agentkernel/board.js" */
import { createHash } from "node:crypto";
import { canonical } from "../core/wire.js";
import { id } from "../core/graph.js";
import { openBoardDriver } from "./board.js";

/** @param {string} code @returns {never} */
function fail(code) {
  throw Object.assign(new Error("GitHub observation " + code), { code });
}

/** @param {unknown} input @returns {Record<string, unknown>} */
function record(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("invalid");
  return /** @type {Record<string, unknown>} */ (input);
}

/** @param {unknown} input */
function positive(input) {
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 1) fail("invalid");
  return input;
}

/** @param {unknown} input */
function clock(input) {
  if (typeof input !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(input)) fail("invalid");
  const ms = Date.parse(input);
  if (!Number.isSafeInteger(ms) || new Date(ms).toISOString() !== (input.length === 20 ? input.replace("Z", ".000Z") : input)) fail("invalid");
  return ms;
}

/** @param {unknown} value */
function digest(value) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

/** @param {Record<string, unknown>} row */
function content(row) {
  if (typeof row.body !== "string" && row.body !== null) fail("invalid");
  return { id: positive(row.id), author: positive(record(row.user).id), body: row.body ?? "" };
}

/** @param {GitHubSnapshot} snapshot @param {number} repositoryId */
function normalize(snapshot, repositoryId) {
  const repo = record(snapshot.repository), issue = record(snapshot.issue);
  const name = repo.full_name;
  if (repo.id !== repositoryId || typeof name !== "string" ||
      !/^[a-z\d-]+\/[\w.-]+$/iu.test(name)) fail("repository");
  const base = "https://api.github.com/repos/" + name;
  const item = String(positive(issue.number));
  const issueUrl = base + "/issues/" + item;
  if (issue.url !== issueUrl || issue.repository_url !== base ||
      !["open", "closed"].includes(String(issue.state)) || typeof issue.state !== "string") fail("mismatch");
  const updated = clock(issue.updated_at);
  const title = issue.title;
  id(title);
  let head = null;
  if (issue.pull_request !== undefined || snapshot.pull !== undefined) {
    const pull = record(snapshot.pull);
    const url = base + "/pulls/" + item;
    const target = record(record(pull.base).repo);
    const sha = record(pull.head).sha;
    if (record(issue.pull_request).url !== url || pull.url !== url || pull.number !== issue.number ||
        target.id !== repositoryId || target.full_name !== name || pull.state !== issue.state ||
        typeof sha !== "string" || !/^[0-9a-f]{40}$/u.test(sha)) fail("mismatch");
    head = sha;
  }
  if (!Array.isArray(snapshot.comments) || issue.comments !== snapshot.comments.length) fail("incomplete");
  const comments = snapshot.comments.map(value => {
    const row = record(value);
    if (row.issue_url !== issueUrl) fail("mismatch");
    const time = clock(row.updated_at);
    if (time > updated) fail("incomplete");
    const message = content(row);
    return { id: message.id, time, hash: digest(message), message };
  }).sort((a, b) => a.id - b.id);
  if (new Set(comments.map(c => c.id)).size !== comments.length) fail("incomplete");
  const description = content(issue);
  const state = { updated, issue: description.id, closed: issue.state === "closed", title, head,
    body: digest(description), comments: comments.map(({ id, time, hash }) => ({ id, time, hash })) };
  return { state, item, description, comments };
}

/** @typedef {ReturnType<typeof normalize>["state"]} Snapshot */
/** @param {Connection} db @param {string} scope @param {GitHubOptions} options @returns {GitHubInbox} */
export function openGitHubInbox(db, scope, options) {
  const { repositoryId, workflow, version, approval = true, current } = options;
  id(workflow);
  id(version);
  const source = "github:" + positive(repositoryId);
  const { board, guarded, bump } = openBoardDriver(db, scope, source, options.flows);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_github_inbox (
    binding TEXT PRIMARY KEY, snapshot TEXT NOT NULL, policy TEXT NOT NULL
  ) STRICT`);
  const get = db.prepare("SELECT * FROM agentkernel_github_inbox WHERE binding=?");
  const save = db.prepare("INSERT OR REPLACE INTO agentkernel_github_inbox VALUES (?,?,?)");
  const policy = canonical({ workflow, version, approval });

  return {
    source,
    receive(snapshot) {
      const { state, item, description, comments } = normalize(snapshot, repositoryId);
      const encoded = canonical(state);
      const binding = canonical([scope, source, item]);
      return guarded(() => {
        const actor = structuredClone(current());
        if (actor.authorized !== true || actor.scope !== scope || actor.source !== source ||
            actor.origin !== undefined || !Number.isSafeInteger(actor.generation) || actor.generation < 1 ||
            !Array.isArray(actor.permissions) || !actor.permissions.includes("manage") ||
            !actor.permissions.includes("receive") || !actor.permissions.includes("read")) fail("denied");
        id(actor.principal);
        id(actor.instance);
        const prior = get.get(binding);
        if (prior && prior.policy !== policy) fail("conflict");
        /** @type {Snapshot | undefined} */
        const old = prior && JSON.parse(String(prior.snapshot));
        if (old && (old.issue !== state.issue || Boolean(old.head) !== Boolean(state.head))) fail("mismatch");
        if (old && state.updated < old.updated) return "stale";
        const card = old && board.read(item, actor);
        if (old && card && (card.head !== old.head || card.title !== old.title ||
            (card.column === "closed") !== old.closed)) fail("conflict");
        if (prior?.snapshot === encoded) return "duplicate";
        if (old && state.updated === old.updated) fail("conflict");
        const known = new Map(old?.comments.map(row => [row.id, row]));
        for (const row of comments) {
          const last = known.get(row.id);
          if (last && (row.time < last.time || row.time === last.time && row.hash !== last.hash)) fail("stale");
        }
        const ids = new Set(comments.map(c => c.id));
        if (old?.comments.some(c => !ids.has(c.id))) fail("incomplete");

        let revision = card?.revision ?? 0;
        const key = canonical([source, state.issue, state.updated]);
        /** @param {BoardEvent} event */
        function apply(event) {
          if (board.apply(event, actor) !== "applied") fail("conflict");
        }
        if (!old) {
          apply({ kind: "create", id: key + "/create", item, revision: ++revision, title: state.title,
            workflow, version, approval, ...(state.head && { head: state.head }) });
        } else {
          if (state.title !== old.title || state.body !== old.body) {
            apply({ kind: "edit", id: key + "/edit", item, revision: ++revision, title: state.title });
          }
          if (state.head && state.head !== old.head) {
            apply({ kind: "head", id: key + "/head", item, revision: ++revision, head: state.head });
          }
        }
        if (!old || old.body !== state.body) {
          apply({ kind: "comment", id: key + "/description", item, body: canonical({ kind: "description", ...description }) });
        }
        for (const row of comments) {
          if (known.get(row.id)?.hash === row.hash) continue;
          apply({ kind: "comment", id: key + "/comment/" + row.id, item,
            body: canonical({ kind: "comment", ...row.message, updatedAtMs: row.time }) });
        }
        if (state.closed !== (old?.closed ?? false)) {
          apply({ kind: state.closed ? "close" : "reopen", id: key + "/state", item, revision: ++revision });
        }
        save.run(binding, encoded, policy);
        bump();
        return "applied";
      });
    }
  };
}
