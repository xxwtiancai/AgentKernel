/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { Projection, ProjectionCounts, ProjectionCursor, ProjectionFrame, ProjectionRead, ProjectionReplay, ProjectionView } from "../agentkernel/projection.js" */
import { id } from "../core/graph.js";
import { transaction } from "./transaction.js";

const fields = ["tasks", "blocked", "waiting", "uncertain", "succeeded", "failed", "cancelled",
  "openGates", "grants", "pendingMail", "ready", "inflight", "unknown", "receipts"];

// Use the same projection for committed changes and for the full repair snapshot.
/** @param {string} data */
function counters(data) {
  const tasks = `json_each(${data}, '$.domain.graph.tasks')`;
  const pending = `json_each(${data}, '$.domain.graph.pending')`;
  return `json_array(
    json_array_length(${data}, '$.domain.graph.tasks'),
    ${fields.slice(1, 7).map(s => `(SELECT count(*) FROM ${tasks} WHERE value->>'status'='${s}')`).join(",")},
    (SELECT count(*) FROM json_each(${data}, '$.domain.gates') WHERE value->'answer' IS NULL),
    (SELECT count(*) FROM json_each(${data}, '$.domain.graph.attempts') WHERE value->'grant' IS NOT NULL),
    (SELECT count(*) FROM json_each(${data}, '$.domain.graph.mail') WHERE value->>'delivery'='pending'),
    ${fields.slice(10, 13).map(s => `(SELECT count(*) FROM ${pending} WHERE value->>'state'='${s}')`).join(",")},
    json_array_length(${data}, '$.domain.receipts'))`;
}

/** @param {Connection} db */
function install(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_projection (
      scope TEXT PRIMARY KEY, generation INTEGER NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agentkernel_projection_changes (
      scope TEXT NOT NULL, generation INTEGER NOT NULL, previous INTEGER NOT NULL,
      revision INTEGER NOT NULL, prior TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(scope, revision)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS agentkernel_projection_capture AFTER UPDATE ON agentkernel_v2
    WHEN NEW.revision > OLD.revision AND json_valid(NEW.data) AND json_valid(OLD.data)
      AND EXISTS (SELECT 1 FROM agentkernel_projection WHERE scope = NEW.scope)
    BEGIN
      INSERT OR REPLACE INTO agentkernel_projection_changes VALUES (
        NEW.scope, json_extract(NEW.data, '$.domain.generation'), OLD.revision, NEW.revision,
        ${counters("OLD.data")}, ${counters("NEW.data")});
      DELETE FROM agentkernel_projection_changes WHERE scope=NEW.scope AND revision<=NEW.revision-1000;
    END`);
}

/** @param {unknown} raw @returns {ProjectionCounts | undefined} */
function parseCounts(raw) {
  if (typeof raw !== "string") return;
  let values;
  try { values = JSON.parse(raw); } catch { return; }
  if (!Array.isArray(values) || values.length !== fields.length ||
      values.some(value => !Number.isSafeInteger(value) || value < 0)) return;
  return /** @type {ProjectionCounts} */ (Object.fromEntries(fields.map((name, index) => [name, values[index]])));
}

/** @param {Connection} db @param {string} scope @returns {Projection} */
export function openProjection(db, scope) {
  id(scope, "scope");
  const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");

  /** @param {ProjectionCursor} watermark
   * @returns {Extract<ProjectionRead, {kind: "blocked"}> |
   * {kind: "source"; view: ProjectionView; data: string; revision: number | null; prior: unknown}} */
  function inspect(watermark) {
    if (!watermark || !Number.isSafeInteger(watermark.generation) || watermark.generation < 1 ||
        !Number.isSafeInteger(watermark.revision) || watermark.revision < 0) {
      return { kind: "blocked", reason: "unverified" };
    }
    if (watermark.scope !== scope) return { kind: "blocked", reason: "scope" };
    if (!exists.get("agentkernel_v2")) return { kind: "blocked", reason: "missing" };
    const source = db.prepare("SELECT revision, data FROM agentkernel_v2 WHERE scope=?").get(scope);
    if (!source) return { kind: "blocked", reason: "missing" };
    const invalid = /** @type {const} */ ({ kind: "blocked", reason: "invalid" });
    if (typeof source.data !== "string") return invalid;
    let saved;
    try { saved = JSON.parse(source.data); } catch { return invalid; }
    const state = saved?.domain;
    const graph = state?.graph;
    const revision = source.revision;
    if (![1, 2, 3].includes(saved?.format) || saved.mode !== "host" || state?.schema !== 2 ||
        graph?.schema !== 1 || graph.scope !== scope || graph.revision !== revision ||
        typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 ||
        ![graph.tasks, graph.attempts, graph.pending, graph.mail, state.receipts, state.gates].every(Array.isArray)) {
      return invalid;
    }
    const head = exists.get("agentkernel_projection") ?
      db.prepare("SELECT generation, revision, data FROM agentkernel_projection WHERE scope=?").get(scope) : undefined;
    if (state.generation !== watermark.generation || (head && head.generation !== state.generation)) {
      return { kind: "blocked", reason: "generation" };
    }
    const previous = head?.revision ?? null;
    if (previous !== null && (typeof previous !== "number" || !Number.isSafeInteger(previous) || previous < 0)) {
      return invalid;
    }
    if (watermark.revision > revision || (previous !== null && previous > revision)) {
      return { kind: "blocked", reason: "regressed" };
    }
    if (watermark.revision < revision) return { kind: "blocked", reason: "stale" };
    const data = db.prepare(`SELECT ${counters("data")} AS counts FROM agentkernel_v2 WHERE scope=?`).get(scope)?.counts;
    const counts = parseCounts(data);
    if (!counts || typeof data !== "string") return invalid;
    const view = { scope, revision, generation: watermark.generation, counts };
    return { kind: "source", view, data, revision: previous, prior: head?.data };
  }

  /** @param {ProjectionCursor} watermark @param {boolean} persist @returns {ProjectionReplay} */
  function advance(watermark, persist) {
    const checked = inspect(watermark);
    if (checked.kind === "blocked") return checked;
    const { view, data, revision, prior } = checked;
    if (view.revision === revision && prior === data) return { kind: "current", view };
    /** @type {ProjectionFrame[]} */
    const frames = [];
    let cursor = revision;
    let value = prior;
    if (cursor !== null && cursor < view.revision && exists.get("agentkernel_projection_changes")) {
      const changes = db.prepare(`SELECT generation, previous, revision, prior, data
        FROM agentkernel_projection_changes WHERE scope=? AND revision>? ORDER BY revision LIMIT 1001`);
      for (const row of changes.all(scope, String(cursor))) {
        const counts = parseCounts(row.data);
        if (!counts || row.generation !== view.generation || row.previous !== cursor ||
            row.prior !== value || typeof row.revision !== "number" || !Number.isSafeInteger(row.revision) ||
            row.revision <= cursor || row.revision > view.revision) break;
        frames.push({ scope, generation: view.generation, previous: cursor, revision: row.revision, counts });
        cursor = row.revision;
        value = row.data;
      }
    }
    if (persist) {
      install(db);
      db.prepare(`INSERT INTO agentkernel_projection VALUES (?, ?, ?, ?)
        ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision, data=excluded.data`)
        .run(scope, view.generation, view.revision, data);
      db.prepare("DELETE FROM agentkernel_projection_changes WHERE scope=?").run(scope);
    }
    if (cursor === view.revision && value === data) return { kind: "replay", frames, view };
    return { kind: "snapshot", reason: revision === null ? "initial" : "gap", view };
  }

  /** @template T @param {() => T} fn @returns {T} */
  function observe(fn) {
    if (db.isTransaction) throw new Error("Read only committed projections");
    db.exec("BEGIN");
    try { return fn(); } finally { db.exec("ROLLBACK"); }
  }
  return {
    read: watermark => observe(() => {
      const checked = inspect(watermark);
      if (checked.kind === "blocked") return checked;
      if (checked.revision !== checked.view.revision || checked.data !== checked.prior) {
        return { kind: "behind", revision: checked.revision };
      }
      return { kind: "current", view: checked.view };
    }),
    replay: watermark => observe(() => advance(watermark, false)),
    sync(watermark) {
      if (db.isTransaction) throw new Error("Wait for the outermost commit");
      return transaction(db, () => advance(watermark, true));
    },
  };
}
