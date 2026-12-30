import type { Connection } from "./sqlite.js"
import type { Approval, Preview, Publication, Release, Workspace, Workspaces } from "./workspace.js"

export type PublicationTarget =
  | { readonly id: string; readonly workspace: Workspace; readonly target: string; readonly skip?: never }
  | { readonly id: string; readonly skip: string; readonly workspace?: never; readonly target?: never }

export interface PublicationPlan {
  readonly task: string
  readonly owner: string
  readonly policy: "stop" | "continue"
  readonly repositories: readonly PublicationTarget[]
}

export type PublicationResult = { readonly id: string } & (
  | { readonly status: "pending" | "stale" }
  | { readonly status: "unknown" }
  | { readonly status: "skipped"; readonly reason: string }
  | { readonly status: "conflict"; readonly paths: readonly string[] }
  | { readonly status: "failed"; readonly code: string }
  | { readonly status: "published"; readonly receipt: Publication }
)

export interface PublicationSummary {
  readonly complete: boolean
  readonly repositories: readonly PublicationResult[]
}

export interface PublicationHost {
  current(): {
    readonly task: string
    readonly owner: string
    readonly authorized: boolean
    readonly permissions: readonly ("read" | "publish" | "release")[]
  }
  workspace(repository: string): Workspaces
  approval(repository: string, review: Extract<Preview, { status: "ready" }>): Approval | undefined
  /** Only confirm after fencing the original publisher and its Git processes. */
  fenced?(repository: string, decision: string): boolean
}

export interface PublicationBatch {
  read(): PublicationSummary
  publish(repositories: readonly string[]): PublicationSummary
  recover(): PublicationSummary
  release(repository: string, evidence: { instance: string; stopped: boolean }): Release
}

export declare function openPublicationBatch(db: Connection, plan: PublicationPlan, host: PublicationHost): PublicationBatch
