import type { CompletionPlan, CohortFacts } from "agentkernel-scheduler/v2"

export type Choice = Exclude<CompletionPlan, { kind: "unknown" }>
export type Mode = "native" | "shadow" | "kernel"
interface Observation {
  readonly mode: Mode
  readonly generation: number
  readonly role?: "dispatch" | "delivery"
  readonly allowed?: boolean
  readonly facts?: CohortFacts
  readonly choice?: CompletionPlan
  readonly agrees: boolean
}
export declare function switchCohort(runtime: object, thread: string, expected: number, mode: Mode,
  observe?: (input: Observation) => void, role?: "delivery" | "dispatch"): number
export declare function selectCohort<Run>(
  runtime: object, input: { parentRun: Run | undefined }, live: (run: Run) => boolean
): undefined | { decision: Choice | undefined; observe(result: unknown): void }

export interface Stamp {
  readonly role: "delivery" | "dispatch"
  readonly thread: string
  readonly holder: string
  readonly generation: number
  readonly mode: Mode
}
export declare const schema: string
export declare function currentClaim(runtime: object, thread: string, role: Stamp["role"]): Stamp
export declare function checkClaim(runtime: object, proof: Stamp): void
type Approval = { readonly proof: Stamp; readonly allowed: boolean }
export declare function question(runtime: object, task: object, request: object, live: boolean, response: string): Approval
export declare function admission(runtime: object, command: object, run: object, node?: object): Approval
