import type { CompletionPlan, CohortFacts } from "agentkernel-scheduler/v2"

export type Choice = Exclude<CompletionPlan, { kind: "unknown" }>
type Mode = "native" | "shadow" | "kernel"
interface Observation {
  readonly mode: Mode
  readonly generation: number
  readonly facts?: CohortFacts
  readonly choice?: CompletionPlan
  readonly agrees: boolean
}
export declare function switchCohort(runtime: object, thread: string, expected: number, mode: Mode,
  observe?: (input: Observation) => void): number
export declare function selectCohort<Run>(
  runtime: object, input: { parentRun: Run | undefined }, live: (run: Run) => boolean
): undefined | { decision: Choice | undefined; observe(result: unknown): void }
