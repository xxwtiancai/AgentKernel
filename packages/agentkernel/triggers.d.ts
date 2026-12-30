import type { Connection } from "./sqlite.js"

export type TriggerInput = "manual" | "signal" | "webhook" | "issue" | "pull_request" | "comment" | "chat"
export type TriggerMode = "active" | "paused" | "disabled"
export type CatchUp = { readonly missed: "all" | "latest" } | { readonly missed: "skip"; readonly graceMs: number }

type Recurrence = { readonly firstAtMs: number; readonly everyMs: number } & CatchUp
type Calendar = {
  readonly fromMs: number
  readonly timeZone: string
  readonly hour: number
  readonly minute: number
  /** ISO days, Monday = 1 and Sunday = 7. Omit for a daily schedule. */
  readonly weekdays?: readonly number[]
} & CatchUp

export type TriggerDefinition = { readonly id: string; readonly version: string } & (
  | { readonly kind: Exclude<TriggerInput, "signal">; readonly source: string; readonly quietMs?: number }
  | { readonly kind: "signal"; readonly source: string; readonly wait: string }
  | { readonly kind: "once"; readonly atMs: number }
  | ({ readonly kind: "interval" } & Recurrence)
  | ({ readonly kind: "heartbeat"; readonly session: string; readonly instance: string } & Recurrence)
  | ({ readonly kind: "calendar" } & Calendar)
)

export interface TriggerDelivery {
  readonly kind: TriggerInput
  readonly source: string
  readonly id: string
  readonly payload: unknown
}

export interface TriggerOccurrence {
  readonly key: string
  readonly scope: string
  readonly trigger: string
  readonly version: string
  readonly sequence: number
  readonly dueMs: number
  readonly session: { readonly mode: "new" } | { readonly mode: "signal"; readonly wait: string } | { readonly mode: "resume"; readonly id: string; readonly instance: string }
  readonly input: TriggerDelivery | { readonly kind: "heartbeat" | "interval" | "calendar" | "once" }
}

export interface TriggerStatus {
  readonly definition: TriggerDefinition
  readonly mode: TriggerMode
  readonly revision: number
  readonly sequence: number
  readonly skipped: number
  readonly nextAtMs: number | null
  readonly pending: number
}

export interface TriggerStore {
  define(definition: TriggerDefinition): TriggerStatus
  setMode(id: string, revision: number, mode: TriggerMode): TriggerStatus
  deliver(id: string, delivery: TriggerDelivery): "queued" | "duplicate" | "disabled"
  claim(id: string, record: (event: TriggerOccurrence) => boolean): TriggerOccurrence | undefined
  read(id: string): TriggerStatus
  watermark(): number
}

export interface TriggerOptions {
  readonly now?: () => number
  readonly minimumWatermark?: () => number
}

export declare function openTriggers(db: Connection, scope: string, options?: TriggerOptions): TriggerStore
