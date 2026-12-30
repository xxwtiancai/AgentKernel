import type { Attempt, CallerQuestion, Id, Status, Turn, TurnResult } from "./coordination.js"

export interface Execution {
  readonly taskId: Id
  readonly rootTaskId: Id
  readonly attemptId: Id
  readonly grant: Id
  readonly scope: Id
  readonly signal: AbortSignal
  readonly notes: readonly string[]
  readonly question?: { id: Id; from: Id }
  progress(value: unknown): void
}

export type Agent<I, O> = (input: I, context: Execution) => O
declare const storageBrand: unique symbol
export interface TeamStorage {
  readonly [storageBrand]: true
}
export interface Session<I, O> {
  readonly id: Id
  run(input: I, context: Execution & { readonly sessionId: Id }): O
}
export declare function session<I, O>(client: Session<I, O>): Agent<I, Promise<Awaited<O>>>

declare const stepType: unique symbol
export interface Step {
  readonly [stepType]: true
}
export type StepResult = TurnResult | { kind: "handoff"; to: Id; then: TurnResult }
export interface Transfer {
  from: Id
  to: Id
  target: Id
  taskId: Id
  epoch: number
}
export type SessionEvidence = { taskId: Id; attemptId: Id; grant: Id } & (
  | { outcome: "succeeded"; value: unknown }
  | { outcome: "failed" | "stopped" }
)
export declare function step(worker: (turn: Turn & Execution) => StepResult | PromiseLike<StepResult>): Step

export type Agents = Readonly<Record<string, Step | Agent<never, unknown>>>
export type AgentInput<F> = F extends Step ? string : F extends Agent<infer I, unknown> ? I : never
export type AgentOutput<F> = F extends Step ? string : F extends Agent<never, infer O> ? Awaited<O> : never

export type Job<A extends Agents, K extends keyof A & string = keyof A & string> =
  K extends keyof A & string ? {
    to: K
    input: AgentInput<A[K]>
    key?: Id
    retries?: number
    after?: readonly Id[]
  } : never

export interface Handle<T> {
  readonly id: Id
  result(options?: { signal?: AbortSignal }): Promise<T>
  cancel(): Promise<Status>
  progress(): AsyncIterable<unknown>
}

export interface ConflictError extends Error {
  readonly code: "conflict"
  readonly taskId: Id
}

export type Blocker =
  | { kind: "dependency" | "dependency_failed" | "question"; id: Id }
  | { kind: "capacity" | "stopping" | "uncertain" }

export interface Inspection {
  readonly id: Id
  readonly rootTaskId: Id
  readonly scope: Id
  readonly owner: Id
  readonly epoch: number
  readonly target: Id
  readonly status: Status
  readonly attempts: readonly Readonly<Attempt>[]
  readonly blockers: readonly Blocker[]
  readonly next: "answer" | "wait" | "result" | "reconcile"
}

export interface WorkTeam<A extends Agents = Agents> {
  delegate<K extends keyof A & string>(job: { to: K } & Job<A, K>): Promise<Handle<AgentOutput<A[K]>>>
  handle(id: Id): Handle<unknown>
  inspect(id: Id): Inspection
  list(): readonly Inspection[]
  close(): void
  reconcile(evidence: SessionEvidence): void
  status(id: Id): Status
  send(message: { to: keyof A & string; text: string }): Promise<Id>
  inbox(): readonly CallerQuestion[]
  reply(replyTo: Id, text: string): Promise<void>
}

export declare function createTeam<A extends Agents>(options: {
  agents: A
  concurrency?: number
  maxDepth?: number
  scope?: Id
  store?: TeamStorage
  allowHandoff?: (transfer: Transfer) => boolean
}): WorkTeam<A>
