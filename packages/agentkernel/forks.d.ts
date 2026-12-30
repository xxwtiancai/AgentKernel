import type { Connection } from "./sqlite.js"
import type { Identity, Roster } from "./membership.js"
import type { Workspace } from "./workspace.js"

export interface ForkProject {
  readonly scope: string
  readonly id: string
}

export interface ForkRef {
  readonly id: string
  readonly session: Identity
  readonly workspace: Pick<Workspace, "id" | "instance">
}

export interface ForkAuthority {
  readonly authorized: true
  readonly identity: Identity
  readonly roster: Roster
  readonly workspaces: readonly ForkRef["workspace"][]
  readonly projects: readonly ForkProject[]
  readonly idle: readonly ForkRef[]
}

export interface ForkInput {
  readonly ref: ForkRef
  readonly title: string
  readonly blockedBy?: readonly ForkRef[]
}

export interface ForkView {
  readonly ref: ForkRef
  readonly title: string
  readonly group: string
  /** Exact creator when the fork was made. The stable id follows subsequent sessions. */
  readonly parent: ForkRef | null
  readonly project: ForkProject | null
  readonly archived: boolean
  readonly revision: number
}

export type ForkChange =
  | { readonly kind: "move"; readonly project: ForkProject | null }
  | { readonly kind: "archive" | "restore" }

export interface ForkRelation {
  readonly id: string
  readonly relation: "parent" | "child" | "sibling" | "blocks" | "blocked-by"
}

export interface ForkDetail extends ForkRelation {
  readonly ref: ForkRef
  readonly title: string
  readonly canSend: boolean
}

export interface ForkStore {
  create(input: ForkInput, project: ForkProject | null): "applied" | "duplicate"
  fork(parent: ForkRef, input: ForkInput): "applied" | "duplicate"
  reopen(previous: ForkRef, session: Identity): "applied" | "duplicate"
  read(id: string): ForkView
  change(root: ForkRef, expectedRevision: number, change: ForkChange): number
  related(format: "brief"): readonly ForkRelation[]
  related(format: "detail"): readonly ForkDetail[]
}

export declare function openForks(db: Connection, scope: string, current: () => ForkAuthority): ForkStore
