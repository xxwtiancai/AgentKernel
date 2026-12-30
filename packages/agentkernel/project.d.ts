import type { Action, Fact, Outgoing, Snapshot, Target, Task } from "./coordination.js"
import type { Domain, DomainEvent } from "./domain.js"
import type { Roster } from "./membership.js"
import type { SubscriptionFact, SubscriptionState } from "./subscriptions.js"
import type { SQLiteOptions } from "./sqlite.js"

export type ProjectFact = Extract<DomainEvent["fact"], { kind: Fact["kind"] | "verdict" }> | SubscriptionFact
type Report = Extract<ProjectFact, { kind: "report" }>
export type ProjectResult =
  | Omit<Report, "attempt" | "grant">
  | Omit<Extract<ProjectFact, { kind: "park" }>, "attempt" | "grant">
  | Omit<Extract<ProjectFact, { kind: "receipt" }>, "action" | "sendGeneration">

export interface ProjectContext {
  readonly owners: readonly string[]
  readonly roster?: Roster
  readonly targets: Readonly<Record<string, Target & { instance?: string }>>
  readonly capacity: number
  readonly nowMs: number
}

export interface ProjectSnapshot extends Snapshot {
  readonly late: readonly Report[]
  readonly reviews: Domain["reviews"]
  readonly subscriptions?: SubscriptionState
}

export interface ProjectOptions {
  readonly scope: string
  readonly pool?: SQLiteOptions["pool"]
  readonly context: ProjectContext | ((state: Snapshot) => ProjectContext)
  acceptAnswer?(task: Task, answer: Extract<Outgoing, { kind: "answer" }>): boolean
  execute(action: Action, state: ProjectSnapshot): ProjectResult | PromiseLike<ProjectResult>
}

export interface Project {
  send(actor: string, id: string, fact: ProjectFact): "applied" | "duplicate" | "stale"
  read(): ProjectSnapshot
  run(actionId: string): Promise<boolean>
  drain(limit?: number): Promise<number>
  recover(): ProjectSnapshot
  close(): void
}

export declare function openProject(file: string, options: ProjectOptions): Project
