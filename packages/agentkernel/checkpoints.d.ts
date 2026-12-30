import type { Connection } from "./sqlite.js"
import type { FlowActor, FlowAddress, FlowOptions, FlowTicket } from "./flows.js"

export type CheckpointPath = readonly Pick<FlowAddress, "state" | "visit" | "item">[]

export interface CheckpointInterrupt {
  readonly id: string
  readonly type: "string" | "number" | "boolean"
}

export interface CheckpointPlan {
  readonly version: string
  readonly outcome: string
  readonly channels: Readonly<Record<string, "single" | "collect">>
  readonly branches: readonly {
    readonly path: CheckpointPath
    readonly interrupts?: readonly CheckpointInterrupt[]
  }[]
}

export interface CheckpointWork {
  readonly key: string
  readonly path: CheckpointPath
  readonly next?: CheckpointInterrupt
}

export interface CheckpointRequest extends CheckpointInterrupt {
  readonly key: string
  readonly path: CheckpointPath
  readonly body: unknown
}

export interface CheckpointReply extends Pick<CheckpointRequest, "key" | "path" | "id"> {
  readonly value: string | number | boolean
}

export interface CheckpointSegment extends CheckpointWork {
  readonly history: readonly (CheckpointRequest & CheckpointReply)[]
}

export interface CheckpointSnapshot {
  readonly ready: readonly CheckpointWork[]
  readonly waiting: readonly CheckpointRequest[]
  readonly staged: readonly CheckpointPath[]
  readonly finished: boolean
}

export interface CheckpointRound {
  read(): CheckpointSnapshot
  /** Commit a request body or final channel writes with a synchronous local write. */
  record<T>(work: CheckpointWork, write: (segment: CheckpointSegment) =>
    T & (Extract<T, PromiseLike<unknown>> extends never ? unknown : never)): "applied" | "duplicate"
  resume(replies: readonly CheckpointReply[]): "applied" | "duplicate"
  finish(): "applied" | "duplicate"
}

export interface CheckpointStore {
  attach(ticket: FlowTicket, plan: CheckpointPlan, currentActor: () => FlowActor): CheckpointRound
}

export declare function openCheckpoints(db: Connection, scope: string, options?: FlowOptions): CheckpointStore
