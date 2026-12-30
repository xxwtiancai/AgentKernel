export type Id = string
export type Ref = string
export type AgentId = string
export type Status = "ready" | "blocked" | "active" | "waiting" |
  "stopping" | "uncertain" | "succeeded" | "failed" | "cancelled"

/** Local workers return a terminal result or yield the slot while waiting. */
export interface Job {
  to: AgentId
  input: string
  after?: readonly Id[]
}
export interface Turn {
  taskId: Id
  attemptId: Id
  signal: AbortSignal
  input: string
  /** A question expects an answer. Plain notes never start a new turn. */
  question?: { id: Id; from: AgentId }
  notes: readonly string[]
  /** Local names survive subsequent turns of this attempt. */
  answers: Readonly<Record<Id, string | undefined>>
}
export type TurnResult =
  | { kind: "done"; text: string }
  | { kind: "ask"; to: AgentId; questionId: Id; text: string }
  | { kind: "join"; children: Readonly<Record<Id, Job>> }
export type Worker = (turn: Turn) => TurnResult | PromiseLike<TurnResult>
export interface CallerQuestion {
  id: Id
  from: AgentId
  text: string
  taskId: Id
  attemptId: Id
  rootTaskId: Id
}
export interface ResultError extends Error {
  taskId: Id
  code: "failed" | "cancelled" | "dependency_failed" | "uncertain" | "wait_aborted"
}
export interface Handle {
  readonly id: Id
  result(options?: { signal?: AbortSignal }): Promise<string>
  cancel(): Promise<Status>
}
export interface Team {
  delegate(job: Job): Promise<Handle>
  send(message: { to: AgentId; text: string }): Promise<Id>
  inbox(): readonly CallerQuestion[]
  reply(replyTo: Id, text: string): Promise<void>
  status(taskId: Id): Status
}
export declare function createTeam(options: {
  agents: Readonly<Record<AgentId, Worker>>
  concurrency: number
  /** Maximum child depth. A root has depth zero. Defaults to 32. */
  maxDepth?: number
}): Team

/** Host-owned view. Identifiers are local to the scope. Bodies can be opaque references. */
export interface Task {
  id: Id
  lane: Id
  owner: AgentId
  epoch: number
  target: AgentId
  input: Ref
  after: readonly Id[]
  waitsFor: readonly Wait[]
  status: Status
  current?: Id
  /** A task created by park belongs to this attempt, unlike an after dependency. */
  parentAttempt?: Id
  /** Only set for a turn created to answer a specific message. */
  question?: Id
  /** Notification-only turns do not trigger another result notification. */
  notice?: Id
  dependencyFailed?: boolean
  result?: Ref
}
export type Wait =
  | { kind: "task"; id: Id }
  | { kind: "question"; id: Id }
export interface Attempt {
  id: Id
  task: Id
  phase: "dispatching" | "running" | "parked" | "unknown" | "ended"
  /** A resumed attempt acquires a different grant for each turn. */
  grant?: Id
  /** Remains available for correlating a report after release. */
  turnGrant?: Id
  /** Reports must include the grant of a resumed turn. */
  resumed?: boolean
  session?: Id
  run?: Id
  stopRequested: boolean
}
interface Addressed {
  id: Id
  from: AgentId
  to: AgentId
  body: Ref
}
/** Role-addressed questions can follow a handoff. Named approvals never do. */
type Bound = { task: Id; attempt: Id; followOwner?: boolean }
export type Outgoing = Addressed & (
  | { kind: "note" }
  | (Bound & { kind: "question" })
  | (Bound & { kind: "answer"; replyTo: Id })
)
export type Mail = (Outgoing | (Addressed & Bound & { kind: "result" })) & {
  delivery: "pending" | "accepted" | "unknown" | "rejected" | "suppressed"
}
export interface Capabilities {
  /** Preferred routes in order, subject to the current session state. */
  routes: readonly ("steer" | "queue" | "wake")[]
  lookup: boolean
  dedup: boolean
  cancel: boolean
}
export interface Target {
  state: "idle" | "busy" | "held" | "offline"
  caps: Capabilities
}
export interface Snapshot {
  schema: 1
  scope: Id
  revision: number
  tasks: readonly Task[]
  attempts: readonly Attempt[]
  mail: readonly Mail[]
  pending: readonly Action[]
  lastLane?: Id
  /** Active lane rotation, so a new lane cannot pass an older waiting lane. */
  laneOrder?: readonly Id[]
  /** Unique grants issued by an external admission authority. */
  hostGrants?: readonly Id[]
}
export interface Context {
  nowMs: number
  /** Total grants for this scope, after subtracting external use. */
  capacity: number
  targets: Readonly<Record<AgentId, Target>>
  /** Only these task IDs may start. Recompute between decisions. */
  eligible: readonly Id[]
  /** In host mode only an explicit admit can start a turn. */
  admission: "kernel" | "host"
}
export type WaitingItem =
  | { kind: "question"; id: Id; to: AgentId; body: Ref; followOwner?: boolean }
  | { kind: "task"; id: Id; to: AgentId; input: Ref; after: readonly Id[] }
export type Fact =
  | { kind: "submit"; task: Id; lane: Id; to: AgentId; input: Ref; after: readonly Id[] }
  | { kind: "post"; mail: Outgoing }
  | { kind: "admit"; task: Id; grant: Id }
  | { kind: "park"; attempt: Id; grant: Id; open: readonly WaitingItem[]; waitFor: readonly Wait[] }
  | { kind: "release"; grant: Id }
  /** Reuse an unexpired downstream idempotency key for a message only. */
  | { kind: "redeliver"; action: Id; validUntilMs: number }
  | { kind: "report"; attempt: Id; grant?: Id; result: Ref; outcome: "succeeded" | "failed" }
  | { kind: "stopped"; attempt: Id; grant: Id }
  | { kind: "receipt"; action: Id; evidence: "accepted" | "rejected" | "unknown" | "stopped"
      session?: Id; run?: Id; sendGeneration?: number }
  | { kind: "handoff"; task: Id; epoch: number; to: AgentId }
  | { kind: "retry" | "stop"; task: Id; epoch: number }
  | { kind: "tick" }
export interface Event {
  schema: 1
  id: Id
  scope: Id
  actor: AgentId
  fact: Fact
}
type PlannedIntent =
  | { kind: "start" | "resume"; task: Id; attempt: Id; grant: Id; target: AgentId; messageIds: readonly Id[] }
  | { kind: "cancel"; attempt: Id; target: AgentId }
type PassiveIntent =
  | { kind: "deliver"; message: Id; route: "steer" | "queue" | "wake"; target: AgentId }
  | { kind: "inspect"; original: Id; target: AgentId }
type Guard = { task: Id; epoch: number; attempt?: Id }
export type Action = {
  id: Id
  state: "ready" | "inflight" | "unknown"
  /** Managed deliveries start at one. Each authorized retransmission keeps the ID and advances this count. */
  sendGeneration?: number
  redeliveryUntilMs?: number
} & (
  | { intent: PlannedIntent; guard: Guard }
  | { intent: PassiveIntent; guard?: Guard }
)
export interface Decision {
  expectedRevision: number
  next: Snapshot
  /** Newly created actions only. The full outbox is in next.pending. */
  actions: readonly Action[]
  reasons: readonly { subject: Id; code: string }[]
}
export declare function initialSnapshot(scope: Id): Snapshot
/** Pure decision. The host owns authentication, inbox deduplication and atomic commit. */
export declare function plan(snapshot: Snapshot, event: Event, context: Context): Decision
