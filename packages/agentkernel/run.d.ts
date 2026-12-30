import type { AgentInput, AgentOutput, Agents, Job, WorkTeam } from "./agents.js"

export interface RunOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

/** retries authorizes additional submissions only after a confirmed failure. */
export type Stage<To extends string = string> = { to: To; key?: string; retries?: number }
export type RunJob = Stage & { input: unknown; after?: readonly string[] }
export type Workflow<J = RunJob, To extends string = string> =
  | J
  | { series: readonly [J, ...Stage<To>[]] }
  | { parallel: Readonly<Record<string, J>> }
  | { map: readonly J[]; limit: number }

type Output<A extends Agents, J> = J extends { to: infer K extends keyof A } ? AgentOutput<A[K]> : never
type Compatible<A extends Agents, S> =
  S extends readonly [infer First, infer Next extends { to: keyof A }, ...infer Rest]
    ? Output<A, First> extends AgentInput<A[Next["to"]]> ? Compatible<A, [Next, ...Rest]> : never
    : unknown

type Result<A extends Agents, D> =
  D extends { series: readonly [...unknown[], infer Last] } ? Output<A, Last> :
  D extends { parallel: infer Jobs } ? { -readonly [K in keyof Jobs]: Output<A, Jobs[K]> } :
  D extends { map: readonly (infer Item)[] } ? Output<A, Item>[] :
  Output<A, D>

/** Validate and copy the inputs before the first submission. */
export declare function workflow<const D extends Workflow>(definition: D): D

export declare function run<
  A extends Agents,
  const D extends Workflow<Job<NoInfer<A>> & { retries?: number }, keyof NoInfer<A> & string>,
>(
  team: WorkTeam<A>,
  definition: D & (D extends { series: infer S } ? Compatible<A, S> : unknown),
  options?: RunOptions,
): Promise<Result<A, D>>
