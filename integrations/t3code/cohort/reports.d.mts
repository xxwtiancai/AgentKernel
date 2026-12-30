import type { ReportDecision } from "agentkernel-scheduler/v2"
export interface CommittedBatch {
  readonly task: { readonly id: string }
  readonly owner: { readonly id: string }
}
export declare function knownBatch<T extends { event: { payload: unknown } }>(events: readonly T[]): CommittedBatch | null
export declare function assessBatchReplay(command: object, receipt: object, known: CommittedBatch | null,
  projection: object | null, authorized: boolean): ReportDecision

export declare function approved(runtime: object, stamp: object): boolean
export declare function assessAcceptance(input: object, message: object, run: object | undefined,
  authorized: boolean): ReportDecision
