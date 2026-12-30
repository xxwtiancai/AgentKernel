import type { Identity } from "./membership.js"

export type TerminalOutcome = "succeeded" | "failed" | "cancelled"

interface Watch {
  readonly id: string
  readonly source: string
  readonly mode: "once" | "continuous"
  readonly outcomes: readonly TerminalOutcome[]
  /** Maximum number of adjacent successes in a single notice. */
  readonly limit: number
}

export type SubscriptionFact = ({ kind: "subscribe" } & Watch) | { kind: "unsubscribe"; id: string }

export interface Subscription extends Watch {
  readonly subscriber: Identity
  readonly sourceGeneration: number
  readonly sourceInstance: string
  readonly status: "active" | "consumed" | "cancelled"
}

export interface Completion {
  readonly task: string
  readonly outcome: TerminalOutcome
  readonly attempt?: string
  /** Original result message ID. A cancellation has no result message. */
  readonly message?: string
}

export interface CompletionBatch {
  readonly id: string
  readonly subscription: string
  readonly boundary: number
  readonly items: readonly Completion[]
  readonly state: "pending" | "issued" | "suppressed"
  /** A mixed delivery already left the outbox. Only rejection can authorize a smaller batch. */
  readonly awaiting?: string
}

export interface SubscriptionState {
  readonly rules: readonly Subscription[]
  readonly batches: readonly CompletionBatch[]
  readonly boundary: number
}
