export * from "./batch.js"

export interface Workspace {
  readonly id: string
  readonly instance: string
  readonly directory: string
  readonly base: string
}

export interface Change {
  readonly instance: string
  readonly base: string
  readonly revision: string
  readonly sha256: string
  readonly patch: Uint8Array
}

export interface Review {
  readonly instance: string
  readonly target: string
  readonly previous: string
  readonly revision: string
  readonly sha256: string
  readonly tree: string
  readonly version: string
}

export type Preview =
  | (Review & { readonly status: "ready" })
  | (Review & { readonly status: "conflict"; readonly paths: readonly string[] })

export interface Approval {
  readonly id: string
  readonly owner: string
  readonly actor: string
  readonly allowed: true
  readonly target: string
  readonly operation: "apply" | "rollback"
  readonly version: string
  readonly expiresAtMs: number
}

export interface Publication {
  readonly decision: string
  readonly actor: string
  readonly owner: string
  readonly target: string
  readonly previous: string
  readonly revision: string
  readonly version: string
}

export type Release =
  | { readonly status: "preserved"; readonly reason: "dirty" | "active" }
  | { readonly status: "released"; readonly archive: string; readonly revision: string }

export interface Workspaces {
  prepare(owner: string, request: { id: string; base: string }, initialize?: (item: Workspace) => void): Workspace
  capture(owner: string, item: Workspace): Change
  preview(owner: string, item: Workspace, target: string): Preview
  /** Read an exact historical receipt. The original approval may have expired. */
  published(item: Workspace, preview: Extract<Preview, { status: "ready" }>, authority: Approval): Publication | undefined
  apply(item: Workspace, preview: Extract<Preview, { status: "ready" }>, authority: Approval): Publication
  /** Inspect a prior, independently authorized rollback without issuing a new write. */
  rolledBack(receipt: Publication, authority: Approval): Publication | undefined
  rollback(receipt: Publication, authority: Approval): Publication
  release(owner: string, item: Workspace, evidence: { instance: string; stopped: boolean }): Release
  close(): void
}

export declare function openWorkspaces(options: { repository: string; root: string }): Workspaces
