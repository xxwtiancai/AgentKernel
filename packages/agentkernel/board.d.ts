import type { Connection } from "./sqlite.js"
import type { FlowOptions } from "./flows.js"

export type BoardPermission = "read" | "manage" | "receive" | "approve" | "check" | "claim" | "retire" | "write"
export interface BoardActor {
  readonly scope: string
  readonly source: string
  readonly principal: string
  readonly instance: string
  readonly generation: number
  readonly authorized: boolean
  readonly human?: boolean
  readonly origin?: string
  readonly retiredRun?: string
  readonly permissions: readonly BoardPermission[]
}

export interface BoardTask {
  readonly title: string
  readonly workflow: string
  readonly version: string
  readonly owner?: string
  readonly thread?: string
  readonly goal?: string
  readonly priority?: number
  readonly team?: string
  readonly milestone?: string
  readonly batch?: string
  readonly labels?: readonly string[]
  readonly after?: readonly string[]
  readonly approval?: boolean
}

export type BoardEvent = { readonly id: string; readonly item: string } & (
  | ({ readonly kind: "create"; readonly revision: number; readonly head?: string } & BoardTask)
  | { readonly kind: "comment"; readonly body: string }
  | { readonly kind: "head"; readonly revision: number; readonly head: string }
  | { readonly kind: "edit"; readonly revision: number; readonly title: string }
  | { readonly kind: "assign"; readonly revision: number; readonly owner: string }
  | { readonly kind: "hold"; readonly revision: number; readonly reason: string }
  | { readonly kind: "release" | "close" | "reopen" | "retry"; readonly revision: number }
  | { readonly kind: "approve" | "check"; readonly revision: number; readonly sequence: number;
      readonly head: string | null; readonly passed: boolean }
)

export interface BoardRun {
  readonly id: string
  readonly session: string
  readonly owner: string
  readonly item: string
  readonly revision: number
  readonly head: string | null
  readonly events: readonly string[]
  readonly approvalSequence: number
  readonly through: number
  readonly prerequisites: readonly string[]
}

export interface BoardCard extends BoardTask {
  readonly item: string
  readonly revision: number
  readonly head: string | null
  readonly hold?: string
  readonly column: "closed" | "running" | "blocked" | "ready" | "review" | "done" | "failed"
  readonly reasons: readonly string[]
  readonly active?: BoardRun
  readonly completed?: BoardRun
  readonly pending: number
}

export interface BoardWrite {
  readonly id: string
  readonly source: string
  readonly scope: string
  readonly item: string
  readonly kind: "status" | "merge_ready"
  readonly revision: number
  readonly head: string | null
  readonly through: number
  readonly run: string
  readonly attempt: number
}

export interface Board {
  apply(event: BoardEvent, actor: BoardActor): "applied" | "duplicate" | "echo" | "stale"
  read(item: string, actor: BoardActor): BoardCard
  list(actor: BoardActor): BoardCard[]
  claim(item: string, actor: BoardActor): BoardRun | undefined
  finish(item: string, run: string, actor: BoardActor): "done" | "continued" | "review" | "failed" | "duplicate" | "stale"
  take(item: string, actor: BoardActor): BoardWrite | undefined
  outstanding(item: string, actor: BoardActor): BoardWrite | undefined
  record(write: BoardWrite, evidence: "accepted" | "unknown" | "not-sent", actor: BoardActor):
    "accepted" | "duplicate" | "unknown" | "retry" | "stale"
}

export declare function openBoard(db: Connection, scope: string, source: string, options?: FlowOptions): Board
