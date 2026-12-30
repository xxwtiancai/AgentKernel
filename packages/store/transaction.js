// Adapted from stablyai/orca 8a238481, lifecycle-transition.ts and
// lifecycle-write-transaction-runner.ts. Copyright (c) 2026 Lovecast Inc.
// MIT license in licenses/orca-MIT.txt.

/**
 * A nested return leaves the caller's transaction open. Consume committed
 * intents separately, after the outermost commit.
 * @template T
 * @param {{readonly isTransaction: boolean, exec(sql: string): void}} db
 * @param {() => T} write
 * @returns {T}
 */
export function transaction(db, write) {
  if (typeof write !== "function" || Object.prototype.toString.call(write) !== "[object Function]") {
    throw new TypeError("Expected a synchronous SQLite write");
  }
  const nested = db.isTransaction;
  if (typeof nested !== "boolean") throw new TypeError("Expected SQLite transaction state");
  db.exec(nested ? "SAVEPOINT ak_write" : "BEGIN IMMEDIATE");
  try {
    const value = write();
    if (value !== null && (typeof value === "object" || typeof value === "function") &&
        "then" in value && typeof value.then === "function") {
      if (value instanceof Promise) value.catch(() => {});
      throw new TypeError("SQLite writes must finish synchronously");
    }
    db.exec(nested ? "RELEASE ak_write" : "COMMIT");
    return value;
  } catch (error) {
    if (db.isTransaction) {
      db.exec(nested ? "ROLLBACK TO ak_write; RELEASE ak_write" : "ROLLBACK");
    }
    throw error;
  }
}
