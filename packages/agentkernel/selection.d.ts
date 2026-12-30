export interface WorkCandidate {
  readonly id: string
  readonly tenant: string
  readonly parent: string
  readonly order: number
  readonly enqueuedAtMs: number
  readonly priority?: number
  readonly manual?: boolean
  readonly deadlineMs?: number
  readonly readyAtMs?: number
  readonly expiresAtMs?: number
  readonly needs: readonly { readonly pool: string; readonly units: number }[]
  readonly blocked?: string
  /** Registered after the current cycle's watermark. Preserve the place without selecting it. */
  readonly deferred?: boolean
}

export interface WorkPool {
  readonly id: string
  readonly capacity: number | null
  readonly used: number
  readonly paused?: boolean
}

export type SelectionPolicy = "fair" | "priority" | "deadline" | "fifo" | "aging"
export interface SelectionCursor {
  readonly tenants: readonly string[]
  readonly parents: readonly { tenant: string; order: readonly string[]; manual: readonly string[] }[]
  readonly waiting?: readonly { readonly id: string; readonly remaining: number }[]
}

export interface SelectionOptions {
  readonly nowMs: number
  readonly policy?: SelectionPolicy
  readonly agingMs?: number
  readonly cursor?: SelectionCursor
  readonly requested?: string
}

export interface Selection {
  readonly selected?: string
  readonly cursor: SelectionCursor
  readonly reasons: readonly { id: string; code: string; pool?: string }[]
}

export declare function selectWork(candidates: readonly WorkCandidate[], pools: readonly WorkPool[],
  options: SelectionOptions): Selection
