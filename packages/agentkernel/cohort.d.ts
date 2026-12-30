export interface CohortBatch {
  readonly generation: number
  readonly message: string
  readonly tasks: readonly string[]
  readonly record: { readonly id: string; readonly run: string | null } | null
  readonly run: { readonly id: string; readonly queued: boolean; readonly input: string | null } | null
}

export interface CohortFacts {
  readonly complete: boolean
  readonly pending: readonly string[]
  readonly applied: readonly string[]
  readonly archived: boolean
  readonly deleted: boolean
  readonly task: {
    readonly id: string
    readonly parent: string | null
    readonly delivery: "unobserved" | "pending" | "claimed" | "delivered" | "acknowledged" | "disposed"
    readonly wake: "always" | "settled_only"
  }
  readonly parent: {
    readonly id: string
    readonly live: boolean
    readonly open: boolean
    readonly nextGeneration: number
    readonly batch: CohortBatch | null
  } | null
}

export type CompletionPlan =
  | { readonly kind: "unknown"; readonly reason: "incomplete" | "stale" }
  | { readonly kind: "suppress"; readonly state: "unchanged" | "disposed" }
  | { readonly kind: "delay" }
  | { readonly kind: "reserve"; readonly generation: number; readonly tasks: readonly string[] }
  | { readonly kind: "merge"; readonly generation: number; readonly message: string;
      readonly tasks: readonly string[]; readonly offer: boolean }

export declare function planCompletion(facts: CohortFacts): CompletionPlan
