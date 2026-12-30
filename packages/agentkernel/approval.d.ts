import type { Identity } from "./membership.js"

export interface ApprovalCall {
  readonly task: string
  readonly attempt: string
  readonly grant: string
  readonly version: string
  readonly invocation: string
  readonly target: string
  readonly resource: string
  readonly action: string
  readonly paramsDigest: string
}

export interface ApprovalRequest {
  readonly kind: "request"
  readonly id: string
  readonly call: ApprovalCall
  readonly to: string
  readonly requested: "once" | "session" | "permanent"
  readonly untilMs: number
}

export type ApprovalCommand =
  | ApprovalRequest
  | { readonly kind: "allow"; readonly id: string; readonly untilMs: number }
  | { readonly kind: "deny" | "withdraw" | "expire"; readonly id: string }
  | { readonly kind: "consume"; readonly id: string; readonly call: ApprovalCall }

export interface ApprovalFact {
  readonly kind: "approval"
  readonly command: ApprovalCommand
}

/** Supply these facts from the authenticated host for every command, including retries. */
export interface ApprovalEvidence {
  readonly scope: string
  readonly principal: string
  readonly instance: string
  readonly generation: number
  readonly memberGeneration?: number
  readonly namespace: string
  readonly policy: string
  readonly source: "human" | "worker" | "host"
  readonly basis: string
  readonly allowed: boolean
  readonly validUntilMs: number
  readonly request: ApprovalRequest
  readonly command: ApprovalCommand
}

export interface ApprovalRecord {
  readonly event: string
  readonly namespace: string
  readonly actor: string
  readonly instance: string
  readonly memberGeneration?: number
  readonly source: ApprovalEvidence["source"]
  readonly policy: string
  readonly basis: string
  readonly atMs: number
}

interface Grant {
  readonly decision: ApprovalRecord
  readonly effective: { readonly duration: "once"; readonly untilMs: number }
}

export type Approval = {
  readonly request: ApprovalRequest
  readonly subject: Identity
  readonly reviewer: Identity
  readonly generation: number
  readonly opened: ApprovalRecord
} & (
  | { readonly status: "pending" }
  | { readonly status: "denied"; readonly decision: ApprovalRecord }
  | ({ readonly status: "allowed" } & Grant)
  | ({ readonly status: "consumed"; readonly use: ApprovalRecord } & Grant)
  | ({ readonly status: "withdrawn" | "expired"; readonly closed: ApprovalRecord } &
    (Grant | { readonly decision?: never; readonly effective?: never }))
)
