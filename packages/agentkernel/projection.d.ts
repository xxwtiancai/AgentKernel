import type { Connection } from "./sqlite.js"

export interface ProjectionCursor {
  readonly scope: string
  readonly generation: number
  readonly revision: number
}

export interface ProjectionCounts {
  readonly tasks: number
  readonly blocked: number
  readonly waiting: number
  readonly uncertain: number
  readonly succeeded: number
  readonly failed: number
  readonly cancelled: number
  readonly openGates: number
  readonly grants: number
  readonly pendingMail: number
  readonly ready: number
  readonly inflight: number
  readonly unknown: number
  readonly receipts: number
}

export interface ProjectionView extends ProjectionCursor {
  readonly counts: ProjectionCounts
}

export interface ProjectionFrame extends ProjectionView {
  /** The preceding committed revision, including atomic multi-action commits. */
  readonly previous: number
}

export type ProjectionRead =
  | { readonly kind: "current"; readonly view: ProjectionView }
  | { readonly kind: "behind"; readonly revision: number | null }
  | { readonly kind: "blocked"; readonly reason: "missing" | "unverified" | "stale" | "regressed" |
      "generation" | "scope" | "invalid" }

export type ProjectionReplay =
  | Exclude<ProjectionRead, { kind: "behind" }>
  | { readonly kind: "snapshot"; readonly reason: "initial" | "gap"; readonly view: ProjectionView }
  | { readonly kind: "replay"; readonly frames: readonly ProjectionFrame[]; readonly view: ProjectionView }

export interface Projection {
  read(watermark: ProjectionCursor): ProjectionRead
  replay(watermark: ProjectionCursor): ProjectionReplay
  sync(watermark: ProjectionCursor): ProjectionReplay
}

/** The host owns this connection and supplies its verified committed watermark. */
export declare function openProjection(db: Connection, scope: string): Projection
