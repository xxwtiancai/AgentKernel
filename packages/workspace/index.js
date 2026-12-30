/** @import { Workspace, Workspaces, Approval, Publication, Preview, Release } from "../agentkernel/workspace.js" */
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { getuid } from "node:process";
import { DatabaseSync } from "node:sqlite";
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { transaction } from "../store/transaction.js";
import { branch, digest, git, oid, refuse, revision } from "./git.js";
export { openPublicationBatch } from "./batch.js";

/** @typedef {{ item: Workspace; owner: string; stamp: string; setup: boolean; link?: string;
 * phase: "allocated" | "initializing" | "ready" | "closing" | "closed";
 * archive?: Extract<Release, {status: "released"}> }} Record */

/** @param {string} path @param {boolean} [file] */
function identity(path, file = false) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat || !(file ? stat.isFile() : stat.isDirectory()) || realpathSync(path) !== path) refuse("stale");
  return [stat.dev, stat.ino, stat.birthtimeNs].join("/");
}

/** @param {Record} record @param {string} common */
function verify(record, common) {
  const { directory } = record.item;
  if (identity(directory) !== record.stamp) refuse("stale");
  const file = join(directory, ".git");
  const stamp = identity(file, true);
  const admin = git(directory, ["rev-parse", "--absolute-git-dir"]).text();
  if (dirname(admin) !== join(common, "worktrees") ||
      readFileSync(join(admin, "gitdir"), "utf8").replace(/\n$/u, "") !== file ||
      git(directory, ["rev-parse", "--show-toplevel"]).text() !== directory ||
      git(directory, ["symbolic-ref", "-q", "HEAD"], [0, 1]).status === 0) refuse("stale");
  const link = digest([stamp, admin, identity(admin)]);
  if (record.link !== undefined && record.link !== link) refuse("stale");
  return link;
}

/** @param {string} path */
function dirty(path) {
  return git(path, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching",
    "--ignore-submodules=none"]).bytes.length !== 0 ||
    git(path, ["ls-files", "-v", "-z"]).text().split("\0").some(row => /^[a-zS]/u.test(row));
}

/** @param {string} path @param {string} ref */
function existing(path, ref) {
  const check = git(path, ["show-ref", "--verify", "--quiet", ref], [0, 1]);
  return check.status === 0 ? revision(path, ref) : undefined;
}

/** @param {{ repository: string; root: string }} options @returns {Workspaces} */
export function openWorkspaces({ repository, root }) {
  if (!isAbsolute(root) || !isAbsolute(repository)) refuse("root");
  const repo = realpathSync(repository);
  if (git(repo, ["rev-parse", "--show-toplevel"]).text() !== repo) refuse("repository");
  const common = realpathSync(git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).text());
  const dir = resolve(root);
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== getuid() || (stat.mode & 0o077) !== 0 || realpathSync(dir) !== dir ||
      dir === repo || dir.startsWith(repo + sep) || repo.startsWith(dir + sep)) refuse("root");
  const file = join(dir, "workspaces.sqlite");
  if (existsSync(file)) identity(file, true);
  else if (readdirSync(dir).length > 0) refuse("root");
  const binding = () => digest([dir, identity(dir), repo, identity(repo), common, identity(common)]);
  const rootId = binding();
  const db = new DatabaseSync(file);
  let closed = false;
  function close() {
    if (!closed) db.close();
    closed = true;
  }
  try {
    db.exec("PRAGMA busy_timeout=30000");
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all();
    if (tables.some(row => row.name !== "root" && row.name !== "leases")) refuse("root");
    db.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS root (key INTEGER PRIMARY KEY, identity TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS leases (key TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT`);
    db.prepare("INSERT OR IGNORE INTO root VALUES (1,?)").run(rootId);
    if (db.prepare("SELECT identity FROM root WHERE key=1").get()?.identity !== rootId) refuse("root");
  } catch (error) {
    close();
    throw error;
  }
  const lookup = db.prepare("SELECT data FROM leases WHERE key=?");
  const write = db.prepare("INSERT OR REPLACE INTO leases VALUES (?,?)");

  /** @param {Record} record */
  function save(record) {
    write.run(record.item.id, canonical(record));
  }

  /** @param {string} owner @param {string} key @returns {Record | undefined} */
  function find(owner, key) {
    id(owner);
    id(key);
    if (binding() !== rootId) refuse("stale");
    const row = lookup.get(key);
    if (!row) return;
    /** @type {Record} */
    const record = JSON.parse(String(row.data));
    if (record.owner !== owner) refuse("denied");
    return record;
  }

  /** @param {string} owner @param {Workspace} item */
  function owned(owner, item) {
    const record = find(owner, item.id);
    if (!record || canonical(record.item) !== canonical(item)) refuse("stale");
    return record;
  }

  /** @type {Workspaces["prepare"]} */
  function prepare(owner, request, initialize) {
    const { id: key, base } = request;
    if (initialize !== undefined && Object.prototype.toString.call(initialize) !== "[object Function]") {
      refuse("initializer");
    }
    if (revision(repo, oid(base)) !== base) refuse("revision");
    const item = transaction(db, () => {
      const prior = find(owner, key);
      if (prior) {
        if (prior.phase === "closing" || prior.phase === "closed") refuse("stale");
        if (prior.item.base !== base || prior.setup !== Boolean(initialize)) refuse("conflict");
        return prior.item;
      }
      const instance = randomUUID();
      const directory = join(dir, instance);
      mkdirSync(directory, { mode: 0o700 });
      const item = { id: key, instance, directory, base };
      save({ owner, item, setup: Boolean(initialize), stamp: identity(directory), phase: "allocated" });
      return item;
    });
    transaction(db, () => {
      const record = owned(owner, item);
      if (record.phase !== "allocated") return;
      if (identity(item.directory) !== record.stamp) refuse("stale");
      if (readdirSync(item.directory).length === 0) {
        git(repo, ["worktree", "add", "--detach", item.directory, base]);
      }
      record.link = verify(record, common);
      if (revision(item.directory, "HEAD") !== base || dirty(item.directory)) refuse("dirty");
      record.phase = "initializing";
      save(record);
    });
    return transaction(db, () => {
      const record = owned(owner, item);
      verify(record, common);
      if (record.phase === "initializing") {
        const outcome = /** @type {unknown} */ (initialize?.(Object.freeze({ ...item })));
        if (outcome && typeof outcome === "object" && "then" in outcome) refuse("initializer");
        verify(record, common);
        record.phase = "ready";
        save(record);
      }
      if (record.phase !== "ready") refuse("stale");
      return item;
    });
  }

  /** @type {Workspaces["capture"]} */
  function capture(owner, item) {
    const record = owned(owner, item);
    if (record.phase !== "ready") refuse("stale");
    verify(record, common);
    const { directory, base, instance } = item;
    const head = revision(directory, "HEAD");
    if (dirty(directory)) refuse("dirty");
    git(repo, ["merge-base", "--is-ancestor", base, head]);
    const patch = git(repo, ["diff", "--no-ext-diff", "--no-textconv", "--binary", "--full-index", base, head, "--"]).bytes;
    return { instance, base, revision: head, sha256: digest(patch), patch };
  }

  /** @type {Workspaces["preview"]} */
  function preview(owner, item, target) {
    const { instance, revision, sha256 } = capture(owner, item);
    const previous = branch(repo, target);
    const result = git(repo, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z",
      previous, revision], [0, 1]);
    const [tree, ...paths] = result.text().split("\0");
    const detail = { instance, target, previous, revision, sha256, tree: oid(tree) };
    const version = digest([rootId, owner, detail]);
    return result.status === 0 ? { ...detail, version, status: "ready" } :
      { ...detail, version, status: "conflict", paths: paths.filter(Boolean) };
  }

  /** @param {string} token */
  function receiptRef(token) {
    return "refs/agentkernel/receipts/" + digest([rootId, token]);
  }

  /** @param {Approval} grant @param {"apply" | "rollback"} op @param {string} target @param {string} version
   * @param {boolean} [historical] */
  function authorize(grant, op, target, version, historical = false) {
    if (binding() !== rootId || grant?.allowed !== true || grant.operation !== op ||
        grant.target !== target || grant.version !== version ||
        ![grant.owner, grant.actor, grant.id].every(s => typeof s === "string" && s.trim()) ||
        !Number.isSafeInteger(grant.expiresAtMs) || !historical && grant.expiresAtMs <= Date.now()) refuse("denied");
  }

  /** @param {Approval} grant @param {string} previous */
  function messageFor(grant, previous) {
    return "AgentKernel " + grant.operation + " " + digest([grant, previous]);
  }

  /** @param {Approval} grant @param {string} previous @returns {Publication | undefined} */
  function receiptFor(grant, previous) {
    const { owner, actor, target, id: decision } = grant;
    const current = existing(repo, receiptRef(decision));
    if (!current) return;
    if (git(repo, ["show", "-s", "--format=%B", current]).text().trimEnd() !== messageFor(grant, previous)) {
      refuse("conflict");
    }
    const receipt = { owner, actor, decision, target, previous, revision: current };
    return { ...receipt, version: digest([rootId, receipt]) };
  }

  /** @param {Workspace} item @param {Extract<Preview,{status:"ready"}>} review @param {Approval} grant */
  function validatePreview(item, review, grant) {
    owned(grant.owner, item);
    const { status, version, ...detail } = review;
    if (status !== "ready" || item.instance !== review.instance ||
        digest([rootId, grant.owner, detail]) !== version) refuse("stale");
  }

  /** @type {Workspaces["published"]} */
  function published(item, review, grant) {
    authorize(grant, "apply", review.target, review.version, true);
    validatePreview(item, review, grant);
    const receipt = receiptFor(grant, review.previous);
    if (receipt && git(repo, ["show", "-s", "--format=%T %P", receipt.revision]).text() !==
        [review.tree, review.previous, review.revision].join(" ")) refuse("conflict");
    return receipt;
  }

  /** @param {Approval} grant @param {string} previous @param {() => {tree: string; parents: string[]}} plan
   * @returns {Publication} */
  function publish(grant, previous, plan) {
    const { target, operation, version } = grant;
    authorize(grant, operation, target, version);
    const prior = receiptFor(grant, previous);
    if (prior) return prior;
    const { tree, parents } = plan();
    if (branch(repo, target) !== previous) refuse("stale");
    const created = oid(git(repo, ["commit-tree", tree, ...parents.flatMap(p => ["-p", p]),
      "-m", messageFor(grant, previous)]).text());
    const input = ["start", "update " + target + " " + created + " " + previous,
      "create " + receiptRef(grant.id) + " " + created, "prepare", "commit", ""].join("\n");
    // Waiting for the writer and computing the preview can exhaust an initially valid grant.
    authorize(grant, operation, target, version);
    git(repo, ["update-ref", "--no-deref", "--stdin"], [0, 1, 128], input);
    return receiptFor(grant, previous) ?? refuse("stale");
  }

  /** @type {Workspaces["apply"]} */
  function apply(item, review, grant) {
    authorize(grant, "apply", review.target, review.version);
    if (review.status !== "ready" || item.instance !== review.instance) refuse("stale");
    return transaction(db, () => {
      validatePreview(item, review, grant);
      return publish(grant, review.previous, () => {
        const actual = preview(grant.owner, item, review.target);
        if (actual.status !== "ready" || canonical(actual) !== canonical(review)) refuse("stale");
        return { tree: actual.tree, parents: [actual.previous, actual.revision] };
      });
    });
  }

  /** @param {Publication} publication @param {Approval} grant @param {boolean} historical */
  function validateRollback(publication, grant, historical) {
    const { version, ...prior } = publication;
    authorize(grant, "rollback", prior.target, version, historical);
    if (prior.owner !== grant.owner || digest([rootId, prior]) !== version ||
        existing(repo, receiptRef(prior.decision)) !== prior.revision ||
        revision(repo, oid(prior.revision) + "^1") !== prior.previous) refuse("stale");
    return { ...prior, tree: oid(git(repo, ["rev-parse", "--verify", oid(prior.previous) + "^{tree}"]).text()) };
  }

  /** @type {Workspaces["rolledBack"]} */
  function rolledBack(publication, grant) {
    const prior = validateRollback(publication, grant, true);
    const receipt = receiptFor(grant, prior.revision);
    if (receipt && git(repo, ["show", "-s", "--format=%T %P", receipt.revision]).text() !==
        [prior.tree, prior.revision].join(" ")) refuse("conflict");
    return receipt;
  }

  /** @type {Workspaces["rollback"]} */
  function rollback(publication, grant) {
    const prior = validateRollback(publication, grant, false);
    return transaction(db, () => publish(grant, prior.revision, () => ({
      tree: prior.tree, parents: [prior.revision],
    })));
  }

  /** @type {Workspaces["release"]} */
  function release(owner, item, evidence) {
    if (item.instance !== evidence.instance) refuse("stale");
    if (evidence.stopped !== true) return { status: "preserved", reason: "active" };
    const scheduled = transaction(db, () => {
      const record = owned(owner, item);
      if (record.phase === "closed" || record.phase === "closing") return true;
      if (record.phase !== "ready" && record.phase !== "initializing") refuse("stale");
      verify(record, common);
      if (dirty(item.directory)) return false;
      const head = revision(item.directory, "HEAD");
      const archive = "refs/agentkernel/archives/" + item.instance;
      if (!existing(repo, archive)) git(repo, ["update-ref", "--no-deref", archive, head, ""]);
      if (revision(repo, archive) !== head) refuse("stale");
      record.archive = { status: "released", archive, revision: head };
      record.phase = "closing";
      save(record);
      return true;
    });
    if (!scheduled) return { status: "preserved", reason: "dirty" };
    return transaction(db, () => {
      const record = owned(owner, item);
      if (!record.archive || revision(repo, record.archive.archive) !== record.archive.revision) refuse("stale");
      if (record.phase === "closed") return record.archive;
      const registered = git(repo, ["worktree", "list", "--porcelain", "-z"]).text().split("\0");
      if (registered.includes("worktree " + item.directory)) {
        verify(record, common);
        if (revision(item.directory, "HEAD") !== record.archive.revision) refuse("stale");
        if (dirty(item.directory)) return /** @type {const} */ ({ status: "preserved", reason: "dirty" });
        git(repo, ["worktree", "remove", item.directory]);
      }
      if (lstatSync(item.directory, { throwIfNoEntry: false })) refuse("stale");
      record.phase = "closed";
      save(record);
      return record.archive;
    });
  }

  return { prepare, capture, preview, published, apply, rolledBack, rollback, release, close };
}
