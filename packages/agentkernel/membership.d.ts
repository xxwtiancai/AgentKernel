export interface Identity {
  scope: string
  actor: string
  instance: string
  generation: number
}
export type MembershipAction = "delegate" | "observe" | "control" | "answer" | "report" | "send"
export interface Permission {
  readonly action: MembershipAction
  readonly target: string
  /** Authorization generation of the target. */
  readonly generation: number
}
export interface Member {
  readonly id: string
  readonly instance: string
  readonly generation: number
  readonly role: string
  readonly kind?: "member" | "session" | "provider" | "user" | "background"
  readonly visibility: "managed" | "observe" | "hidden"
  readonly manager?: string
  readonly profile?: string
  readonly model?: string
  readonly capabilities?: readonly string[]
  readonly permissions: readonly Permission[]
}
export interface SessionLease {
  readonly target: string
  readonly actor: string
  readonly epoch: number
  readonly untilMs: number
}
export interface Roster {
  readonly scope: string
  readonly revision: number
  readonly updatedAtMs: number
  readonly members: readonly (Member & { readonly leftAtRevision?: number })[]
  readonly leases: readonly SessionLease[]
}
export type RosterAuthority = { revision: number; nowMs: number } & (
  | { scope: string; admin: true }
  | (Identity & { admin?: false })
)
export type RosterOperation =
  | { kind: "join"; member: Member }
  | { kind: "leave"; id: string }
  | { kind: "claim"; target: string; untilMs: number }
  | { kind: "renew"; target: string; epoch: number; untilMs: number }
  | { kind: "handoff"; target: string; epoch: number; to: string }
  | { kind: "return"; target: string; epoch: number }
  | { kind: "revoke"; target: string; epoch: number }
export type AccessRequest = Identity & { target: string } & (
  | { action: "control"; leaseEpoch: number; nowMs: number }
  | { action: Exclude<MembershipAction, "control"> }
)
export declare function createRoster(scope: string): Roster
export declare function updateRoster(roster: Roster, operation: RosterOperation, authority: RosterAuthority): Roster
export declare function checkAccess(roster: Roster, request: AccessRequest): boolean
