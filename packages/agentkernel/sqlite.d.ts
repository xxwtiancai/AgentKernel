import type { Action } from "./coordination.js"
import type { Domain, DomainDecision, DomainEvent, Facts } from "./domain.js"
import type { TeamStorage } from "./agents.js"
import type { StoreWatermark } from "./migration.js"
export * from "./projection.js"
export * from "./stream.js"
export * from "./migration.js"
export * from "./allocation.js"
export * from "./budget.js"
export * from "./flows.js"
export * from "./flow-runner.js"
export * from "./triggers.js"
export * from "./github.js"
export * from "./handover.js"
export * from "./board.js"
export * from "./context.js"
export * from "./remote.js"
export * from "./forks.js"
export * from "./operations.js"
export * from "./notifications.js"
export * from "./checkpoints.js"

export interface Connection {
  readonly isTransaction: boolean
  exec(sql: string): void
  prepare(sql: string): {
    get(...args: string[]): Record<string, unknown> | undefined
    all(...args: string[]): Record<string, unknown>[]
    run(...args: (string | number | Uint8Array)[]): { changes: number | bigint }
  }
}
export interface DomainStore {
  read(): Domain
  apply(event: DomainEvent, facts: Facts, expectedRevision?: number): DomainDecision
  claim(actionId: string, facts: Facts): Action | undefined
  recover(facts: Facts): Domain
  unresolved(facts: Facts): readonly {
    action: string
    target: string
    task?: string
    reason: "unknown"
    next: "reconcile"
  }[]
  history(facts: Facts): readonly { event: DomainEvent; namespace: string; instance: string }[]
  close(): void
}
export interface SQLiteOptions {
  readonly pool?: { readonly id: string; readonly capacity: number }
  /** The latest independently verified position of a migrated host scope. */
  readonly watermark?: StoreWatermark
  /** Synchronous independent authority for migrated stores shared with another writer. */
  readonly getWatermark?: () => StoreWatermark
}
export declare function transaction<T>(db: Pick<Connection, "exec" | "isTransaction">,
  write: () => T & (Extract<T, PromiseLike<unknown>> extends never ? unknown : never)): T
export declare function openStore(source: string | Connection, scope: string, options?: SQLiteOptions): DomainStore
export declare function sqlite(path: string): TeamStorage
