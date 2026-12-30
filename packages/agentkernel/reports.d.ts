export interface ReportBinding {
  readonly scope: string
  readonly operation: string
  readonly attempt: string
  readonly grant: string
  readonly instance: string
  readonly generation: number
  readonly version: string
}

export interface BoundReport {
  readonly binding: ReportBinding
  readonly result: unknown
}

export interface ReportAuthority {
  readonly authorized: boolean
  readonly current: ReportBinding | null
  readonly prior?: BoundReport
}

export type ReportDecision = "apply" | "denied" | "unknown" | "stale" | "duplicate" | "conflict"

export declare function assessReport(report: BoundReport, authority: ReportAuthority): ReportDecision
