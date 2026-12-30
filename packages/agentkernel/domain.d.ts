import type { Action, Decision, Event, Fact, Mail, Snapshot, Target, Task } from "./coordination.js"
import type { Roster } from "./membership.js"

export interface Requirement {
  task: string
  condition: "verdict" | "approved"
  version: string
}
interface Review {
  task: string
  attempt: string
  grant: string
  version: string
  decision: "approve" | "reject"
}
type DomainFact =
  | Exclude<Fact, { kind: "submit" | "admit" | "report" }>
  | (Extract<Fact, { kind: "report" }> & { grant: string })
  | (Extract<Fact, { kind: "submit" }> & {
      version?: string
      displayParent?: string
      requires?: readonly Requirement[]
    })
  | { kind: "gate"; task: string; epoch: number; id: string; to: string }
  | { kind: "resolve"; id: string; body: string }
  | { kind: "hold" | "unhold"; task: string; epoch: number; id: string }
  | ({ kind: "verdict" } & Review)
export interface DomainEvent extends Omit<Event, "schema" | "fact"> {
  schema: 2
  fact: DomainFact
}
interface Gate {
  id: string
  task: string
  to: string
  answer?: string
  recipientGeneration?: number
}
interface Receipt {
  key: string
  payload: string
  instance: string
  memberGeneration?: number
  decisionId: string
  revision: number
}
export interface Domain {
  schema: 2
  generation: number
  graph: Snapshot
  rosterRevision?: number
  owners: readonly { task: string; epoch: number; generation: number; targetGeneration: number }[]
  recipients: readonly { message: string; to: string; generation: number }[]
  gates: readonly Gate[]
  holds: readonly { id: string; task: string }[]
  plans: readonly { task: string; version: string; requires: readonly Requirement[]; displayParent?: string }[]
  reviews: readonly Review[]
  instances: readonly { attempt: string; grant: string; instance: string; generation?: number }[]
  receipts: readonly Receipt[]
}
export interface Facts {
  mode: "L2" | "L3"
  policy: string
  generation: number
  nowMs: number
  namespace: string
  principal: string
  instance: string
  authorized: true
  targets: Readonly<Record<string, Target & { instance: string }>>
  capacity: number
  roster?: Roster
  memberGeneration?: number
}
export interface DomainDecision {
  expectedRevision: number
  next: Domain
  decisionId: string
  outcome: "applied" | "duplicate" | "conflict" | "stale"
  actions: readonly Action[]
  reasons: Decision["reasons"]
}
export type Part =
  | { kind: "delivery"; message: Mail; target: Target }
  | (Pick<Snapshot, "tasks" | "attempts" | "lastLane" | "laneOrder"> & {
      kind: "selection"; targets: Facts["targets"]; capacity: number
    })
  | { kind: "readiness"; task: string; dependencies: readonly Pick<Task, "id" | "status">[];
      gates: readonly Gate[]; holds: Domain["holds"] }
export type Advice =
  | { kind: "deliver"; route: "steer" | "queue" | "wake"; target: string; message: string }
  | { kind: "select"; task: string }
  | { kind: "wait" | "ready" }
export declare function createDomain(scope: string, generation?: number): Domain
export declare function decide(state: Domain, event: DomainEvent, facts: Facts): DomainDecision
export declare function decidePart(input: Part): Advice
