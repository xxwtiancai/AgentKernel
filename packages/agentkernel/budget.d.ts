import type { AllocationGrant, AllocationIdentity } from "./allocation.js"
import type { Connection } from "./sqlite.js"

export type BudgetMeasure = "requests" | "tokens" | "costMicros" | "durationMs" | "turns" | "contextTokens"
export type BudgetUsage = Partial<Record<BudgetMeasure, number>>
export type BudgetRule = {
  readonly limit: number
} & (
  | { readonly mode: "hard" | "warn"; readonly metric: Exclude<BudgetMeasure, "contextTokens"> | "launches"
      readonly windowMs?: number }
  | { readonly mode: "hard" | "warn"; readonly metric: "contextTokens" }
  | { readonly mode: "spend"; readonly metric: "costMicros" }
)
export interface BudgetIdentity extends AllocationIdentity {
  readonly account: string
  readonly enforced?: readonly BudgetMeasure[]
  readonly spend?: { readonly costMicros: number; readonly validUntilMs: number }
}
export interface BudgetQuote {
  readonly ceiling?: BudgetUsage
  readonly estimate?: BudgetUsage
}
export interface BudgetReason {
  readonly metric: BudgetRule["metric"]
  readonly code: "unknown" | "unenforced" | "limit" | "breach"
}
export interface BudgetDecision {
  readonly status: "reserved" | "duplicate" | "denied"
  readonly warnings: readonly BudgetReason[]
  readonly blocked: readonly BudgetReason[]
}
export interface BudgetTotal {
  readonly rule: BudgetRule
  readonly charged: number
  readonly held: number
  readonly estimated: number
  readonly projected: number
  readonly unknown: number
  readonly breached: boolean
}
export interface BudgetRecord {
  readonly grant: AllocationGrant
  readonly quote: BudgetQuote
  readonly reservedAtMs: number
  readonly startedAtMs?: number
  readonly phase: "reserved" | "inflight" | "unknown" | "partial" | "settled" | "not-started"
  readonly actual: BudgetUsage
  readonly recordedAtMs: BudgetUsage
}
export interface Budget {
  reserve(grant: AllocationGrant, quote: BudgetQuote, nowMs: number, identity: BudgetIdentity): BudgetDecision
  claim(grant: AllocationGrant, nowMs: number, identity: BudgetIdentity): boolean
  observe(grant: AllocationGrant, evidence: "unknown" | "not-started" | BudgetUsage,
    nowMs: number, identity: BudgetIdentity): boolean
  read(nowMs: number): readonly BudgetTotal[]
  lookup(grantId: string): BudgetRecord | undefined
}
export declare function openBudget(db: Connection, account: string, rules: readonly BudgetRule[]): Budget
