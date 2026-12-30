import type { Connection } from "./sqlite.js"
import type { Facts } from "./domain.js"

/** Persist this independently of any database that can be restored. */
export interface StoreWatermark {
  readonly scope: string
  readonly generation: number
  readonly revision: number
  readonly digest: string
}

export interface StoreBackup {
  readonly watermark: StoreWatermark
  readonly image: string
}

export type StoreMigration = {
  readonly id: string
  readonly expected: StoreWatermark
} & (
  | { readonly kind: "upgrade" | "rollback" }
  | { readonly kind: "restore"; readonly image: string }
)

/** The host must fence all previous writers and external executors before cutover. */
export interface MigrationAuthority extends Facts {
  readonly principal: "@host"
  readonly mode: "L2"
  readonly writersFenced: true
}

/** Export committed state and its late-report journal without emitting any action. */
export declare function backupStore(db: Connection, scope: string, facts: Facts): StoreBackup

/** Advance the generation and revision. Restore only into a new, empty unpooled scope. */
export declare function migrateStore(db: Connection, command: StoreMigration,
  authority: MigrationAuthority): StoreWatermark
