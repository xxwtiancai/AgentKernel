/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { Preview, Approval } from "../agentkernel/workspace.js" */
/** @import { PublicationBatch, PublicationPlan, PublicationHost, PublicationResult, PublicationSummary } from "../agentkernel/batch.js" */
import { id, uniqueIds } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "../store/migration.js";
import { transaction } from "../store/transaction.js";
import { refuse } from "./git.js";

/** @typedef {{ id: string, status: "unknown", review: Extract<Preview, { status: "ready" }>, grant: Approval }} Pending */
/** @typedef {Exclude<PublicationResult, { status: "unknown" }> | Pending} Entry */
/** @typedef {Extract<PublicationPlan["repositories"][number], { workspace: unknown }>} Target */

/** @param {unknown} error */
function reason(error) {
  return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "failure";
}

/** @param {Connection} db @param {PublicationPlan} plan @param {PublicationHost} host @returns {PublicationBatch} */
export function openPublicationBatch(db, plan, host) {
  const definition = canonical(plan);
  /** @type {PublicationPlan} */
  const { task, owner, policy, repositories } = JSON.parse(definition);
  id(task);
  id(owner);
  if (!["stop", "continue"].includes(policy) || !Array.isArray(repositories) || !repositories.length) refuse("invalid");
  uniqueIds(repositories.map(repo => repo.id));
  /** @type {Map<string, Target>} */
  const targets = new Map();
  for (const repo of repositories) {
    if (repo.skip !== undefined) {
      id(repo.skip);
      if (repo.workspace || repo.target) refuse("invalid");
    } else {
      id(repo.target);
      id(repo.workspace.instance);
      targets.set(repo.id, repo);
    }
  }
  uniqueIds([...targets.values()].map(repo => repo.workspace.instance));

  /** @param {"read" | "publish" | "release"} permission */
  function requireAccess(permission) {
    const actor = host.current();
    if (actor?.authorized !== true || actor.owner !== owner || actor.task !== task ||
        !Array.isArray(actor.permissions) || !actor.permissions.includes("read") ||
        !actor.permissions.includes(permission)) refuse("denied");
  }

  requireAccess("read");
  if (db.isTransaction) refuse("uncommitted");
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_publication_batches (
    task TEXT PRIMARY KEY, plan TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_publication_results (
    task TEXT NOT NULL, repository TEXT NOT NULL, entry TEXT NOT NULL, PRIMARY KEY(task, repository)
  ) STRICT`);
  const select = db.prepare("SELECT entry FROM agentkernel_publication_results WHERE task=? AND repository=?");
  const save = db.prepare("INSERT OR REPLACE INTO agentkernel_publication_results VALUES (?,?,?)");
  const key = canonical(task);

  /** @param {string} name @returns {Entry} */
  function load(name) {
    const row = select.get(key, canonical(name));
    if (typeof row?.entry !== "string") refuse("missing");
    return JSON.parse(row.entry);
  }

  /** @param {Entry} result */
  function record(result) {
    save.run(key, canonical(result.id), canonical(result));
  }

  transaction(db, () => {
    const row = db.prepare("SELECT plan FROM agentkernel_publication_batches WHERE task=?").get(key);
    if (row) {
      if (row.plan !== definition) refuse("conflict");
      return;
    }
    db.prepare("INSERT INTO agentkernel_publication_batches VALUES (?,?)").run(key, definition);
    for (const repo of repositories) {
      record(repo.skip === undefined ? { id: repo.id, status: "pending" } :
        { id: repo.id, status: "skipped", reason: repo.skip });
    }
  });

  /** @returns {PublicationSummary} */
  function read() {
    return transaction(db, () => {
      requireAccess("read");
      /** @type {PublicationResult[]} */
      const rows = repositories.map(repo => {
        const row = load(repo.id);
        return row.status === "unknown" ? { id: repo.id, status: "unknown" } : row;
      });
      return { complete: rows.every(row => row.status === "published"), repositories: rows };
    });
  }

  /** @param {Target} repo */
  function reserve(repo) {
    const { id: name, workspace, target } = repo;
    return transaction(db, () => {
      requireAccess("publish");
      const prior = load(name);
      if (prior.status === "published" || prior.status === "unknown") return;
      try {
        const spaces = host.workspace(name);
        const review = spaces.preview(owner, workspace, target);
        if (review.status === "conflict") return record({ id: name, status: "conflict", paths: review.paths });
        const grant = host.approval(name, structuredClone(review));
        if (!grant || grant.owner !== owner || grant.allowed !== true ||
            grant.operation !== "apply" || grant.target !== target ||
            !Number.isSafeInteger(grant.expiresAtMs) || grant.expiresAtMs <= Date.now() ||
            ![grant.actor, grant.id].every(value => typeof value === "string" && value.trim())) refuse("denied");
        if (grant.version !== review.version) refuse("stale");
        /** @type {Pending} */
        const pending = { id: name, status: "unknown", review, grant };
        record(pending);
        return { spaces, expected: canonical(pending) };
      } catch (error) {
        const code = reason(error);
        record(code === "stale" ? { id: name, status: "stale" } : { id: name, status: "failed", code });
      } finally {
        requireAccess("publish");
      }
    });
  }

  /** @param {Target} repo */
  function publish(repo) {
    const claim = reserve(repo);
    if (!claim) return;
    // Git commits the branch and decision together. Keep the durable intent if SQLite loses the reply.
    transaction(db, () => {
      requireAccess("publish");
      const row = load(repo.id);
      if (!("grant" in row) || canonical(row) !== claim.expected) return;
      try {
        const receipt = claim.spaces.apply(repo.workspace, row.review, row.grant);
        record({ id: repo.id, status: "published", receipt });
      } catch (error) {
        const code = reason(error);
        if (code === "stale") record({ id: repo.id, status: "stale" });
        else if (["dirty", "unsafe_target", "denied"].includes(code)) {
          record({ id: repo.id, status: "failed", code });
        }
      }
    });
  }

  return {
    read,
    publish(names) {
      if (db.isTransaction) refuse("uncommitted");
      requireAccess("publish");
      uniqueIds(names);
      const selected = new Set(names);
      for (const name of selected) if (!targets.has(name)) refuse("invalid");
      for (const repo of targets.values()) {
        if (selected.has(repo.id)) publish(repo);
        if (policy === "stop" && load(repo.id).status !== "published") break;
      }
      return read();
    },
    recover() {
      if (db.isTransaction) refuse("uncommitted");
      requireAccess("publish");
      for (const repo of targets.values()) {
        const published = transaction(db, () => {
          requireAccess("publish");
          const row = load(repo.id);
          if (!("grant" in row)) return row.status === "published";
          let receipt, fenced = false;
          try {
            const spaces = host.workspace(repo.id);
            const lookup = () => spaces.published(repo.workspace, row.review, row.grant);
            receipt = lookup();
            if (!receipt && host.fenced?.(repo.id, row.grant.id) === true) {
              fenced = true;
              receipt = lookup();
            }
          } catch (error) {
            if (reason(error) === "denied") throw error;
            // A failed read proves neither publication nor nonexecution.
            return false;
          } finally {
            requireAccess("publish");
          }
          if (receipt) record({ id: repo.id, status: "published", receipt });
          else if (fenced) record({ id: repo.id, status: "failed", code: "not-published" });
          return Boolean(receipt);
        });
        if (policy === "stop" && !published) break;
      }
      return read();
    },
    release(name, evidence) {
      if (db.isTransaction) refuse("uncommitted");
      const repo = targets.get(name);
      if (!repo) refuse("invalid");
      requireAccess("release");
      const spaces = host.workspace(name);
      requireAccess("release");
      if (load(name).status !== "published") refuse("unconfirmed");
      return spaces.release(owner, repo.workspace, evidence);
    },
  };
}
