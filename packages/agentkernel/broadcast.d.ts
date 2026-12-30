import type { Identity } from "./membership.js"
import type { MailPriority } from "./mailbox.js"

export type Audience = { kind: "role"; role: string } |
  { kind: "members"; members: readonly string[] } | { kind: "team" }

export interface BroadcastFact {
  kind: "broadcast"
  id: string
  body: string
  audience: Audience
  freeze: "submit" | "delivery"
  priority: MailPriority
}

export interface BroadcastCopy {
  readonly to: string
  readonly instance: string
  readonly generation: number
  readonly message: string
}

export interface Broadcast extends BroadcastFact {
  readonly sender: Identity
  /** Absent while waiting for a deliverable endpoint. An empty list is final. */
  readonly recipients?: readonly BroadcastCopy[]
  readonly rosterRevision?: number
}
