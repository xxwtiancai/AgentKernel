import type { Connection } from "./sqlite.js"
import type { Identity, Roster } from "./membership.js"
import type { FlowFields } from "./flows.js"
import type { StreamResult } from "./stream.js"

export interface ContextSpace {
  readonly scope: string
  readonly kind: "user" | "team" | "project" | "run"
  readonly id: string
}

export interface ContextRef {
  readonly space: ContextSpace
  readonly key: string
  readonly revision: number
}

export interface ContextMessage {
  readonly run: string
  readonly task: string
  readonly attempt: string
  readonly id: string
  readonly kind: "note" | "question" | "pending" | "answer" | "result" | "tool"
}

export type ContextPurpose = "work" | "review" | "handoff"

export type ContextAuthority = {
  readonly space: ContextSpace
  readonly identity: Identity
  readonly roster: Roster
  readonly authorized: true
  readonly maxBytes?: number
} & (
  | { readonly purpose: "work"; readonly write: boolean }
  | { readonly purpose: "review" | "handoff"; readonly visible: readonly ContextRef[]; readonly fork?: string }
)

export type ContextVisibility = "private" | {
  readonly readers: readonly Identity[]
  readonly editors?: readonly Identity[]
  readonly purposes: readonly ContextPurpose[]
}

export interface ContextEntry {
  readonly kind: "instruction" | "role" | "constraint" | "message" | "memory" | "artifact" | "summary" | "pending"
  readonly value: unknown
  readonly visibility: ContextVisibility
  readonly messages?: readonly ContextMessage[]
}

export interface ContextItem extends ContextRef {
  readonly kind: ContextEntry["kind"] | "output"
  readonly value: unknown
  readonly messages: readonly ContextMessage[]
}

export interface ContextSelection {
  readonly purpose: ContextPurpose
  readonly refs: readonly ContextRef[]
  readonly maxBytes: number
}

export interface ContextView {
  readonly purpose: ContextPurpose
  readonly items: readonly ContextItem[]
  readonly omitted: readonly ContextRef[]
  readonly outstanding: readonly ContextMessage[]
}

export interface ContextOutput {
  readonly key: string
  readonly expected: number
  readonly message: ContextMessage & { readonly kind: "result" | "tool" }
  readonly parts: number
  readonly fields: FlowFields
}

export interface ContextStore {
  write(key: string, expected: number, entry: ContextEntry): ContextRef
  remove(ref: ContextRef): ContextRef
  read(key: string): ContextItem | undefined
  search(text: string, limit: number): readonly ContextRef[]
  select(selection: ContextSelection): ContextView
  fork(id: string, recipient: Identity, selection: ContextSelection): "applied" | "duplicate"
  snapshot(id: string): ContextView
  append(output: ContextOutput, sequence: number, text: string): StreamResult
  partial(output: ContextOutput): { readonly through: number; readonly text: string }
  publish(output: ContextOutput, visibility: ContextVisibility): ContextRef
}

export declare function openContext(db: Connection, space: ContextSpace, current: () => ContextAuthority): ContextStore
