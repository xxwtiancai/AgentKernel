import type { Mail } from "./coordination.js"
import type { Identity } from "./membership.js"
import type { MailSelection } from "./mailbox.js"
import type { Domain, Facts } from "./domain.js"

export interface InboxFact {
  readonly kind: "inbox"
  readonly operation: "read" | "confirm" | "quarantine" | "restore"
  readonly revision: number
  readonly messages: readonly string[]
}

interface InboxMarks {
  readonly readAtMs?: number
  readonly confirmedAtMs?: number
  readonly quarantinedAtMs?: number
}

export interface InboxReceipt extends InboxMarks {
  readonly recipient: Identity
  readonly message: string
}

export interface InboxAuthority extends Facts {
  /** IDs the host currently authorizes for body access, independent of the query. */
  readonly bodyIds?: readonly string[]
}

export type InboxQuery = Identity & {
  readonly revision: number
  readonly limit: number
  readonly order?: "priority" | "fifo"
  readonly view?: "unread" | "unconfirmed" | "all" | "quarantined"
  readonly types?: readonly Mail["kind"][]
  readonly after?: string
} & (
  | { readonly bodies?: false; readonly contains?: never }
  | { readonly bodies: true; readonly contains?: string }
)

type InboxItem = InboxMarks & {
  readonly id: string
  readonly kind: Mail["kind"]
  readonly from: string
  readonly delivery: Mail["delivery"]
  readonly task?: string
  readonly attempt?: string
  readonly replyTo?: string
  readonly body?: string
}

export type InboxPage =
  | Extract<MailSelection, {kind: "unknown"}>
  | ({ kind: "page"; revision: number; items: readonly InboxItem[] } & (
      | { hasMore: true; next: string }
      | { hasMore: false }
    ))

/** Read a page without acknowledging, dispatching, or advancing any message. */
export declare function readInbox(state: Domain, query: InboxQuery, authority: InboxAuthority): InboxPage
