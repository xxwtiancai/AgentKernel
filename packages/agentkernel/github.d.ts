import type { Connection } from "./sqlite.js"
import type { FlowOptions } from "./flows.js"
import type { BoardActor } from "./board.js"

export interface GitHubSnapshot {
  readonly repository: unknown
  readonly issue: unknown
  readonly pull?: unknown
  readonly comments: readonly unknown[]
}

export interface GitHubOptions {
  readonly repositoryId: number
  readonly workflow: string
  readonly version: string
  readonly approval?: boolean
  readonly flows?: FlowOptions
  readonly current: () => BoardActor
}

export interface GitHubInbox {
  readonly source: string
  receive(snapshot: GitHubSnapshot): "applied" | "duplicate" | "stale"
}

export declare function openGitHubInbox(db: Connection, scope: string, options: GitHubOptions): GitHubInbox
