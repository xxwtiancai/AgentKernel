import type { Identity } from "./membership.js"

export type MailPriority = "urgent" | "high" | "normal"

export interface MailEnvelope {
  readonly scope: string
  readonly id: string
  readonly type: string
  readonly to: string
  readonly generation: number
  readonly sequence: number
  readonly priority: MailPriority
  readonly unread: boolean
  readonly visible: boolean
}

export interface MailboxSnapshot {
  readonly reader: Identity
  readonly revision: number
  readonly authorized: boolean
  readonly complete: boolean
  readonly order: "priority" | "fifo"
  readonly entries: readonly MailEnvelope[]
}

export interface MailQuery extends Identity {
  readonly revision: number
  readonly types: readonly string[]
  readonly limit: number
  readonly after?: string
}

export type MailSelection =
  | { kind: "unknown"; reason: "invalid" | "authority" | "incomplete" | "stale" }
  | ({ kind: "selected"; messageIds: readonly string[] } & (
      | { hasMore: true; next: string }
      | { hasMore: false }
    ))

export declare function selectMail(snapshot: MailboxSnapshot, request: MailQuery): MailSelection
