export type ProviderPressure =
  | { readonly phase: "healthy" }
  | {
      readonly phase: "probing" | "recovering"
      readonly limit: number
      readonly nextAt: number
      readonly blockedUntil: number
      readonly reducedAt: number
    }

export interface PressureState {
  readonly account: string
  readonly sequence: number
  readonly nowMs: number
  readonly pressure: ProviderPressure
  readonly boundaryLaunch?: number
  readonly last: string | null
}

export interface QuotaWindow {
  readonly account: string
  readonly id: string
  readonly untilMs: number | null
  readonly modelIds?: readonly string[]
}

export interface PressureFacts {
  readonly account: string
  readonly nowMs: number
  readonly recent: number
  readonly model?: string
  readonly windows?: readonly QuotaWindow[]
  readonly grantedAtMs?: number
}

export type PressureEvent = {
  readonly account: string
  readonly nowMs: number
  readonly sequence: number
} & (
  | { readonly kind: "probe" | "quota-opened" }
  | { readonly kind: "limited"; readonly recent: number; readonly untilMs?: number }
  | ({ readonly kind: "launch" } & Omit<PressureFacts, "grantedAtMs">)
  | { readonly kind: "success"; readonly launchedAtMs: number; readonly acceptedAtMs: number; readonly launchSequence?: number }
)

export type PressureDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: "clock" | "account" | "concurrency" }
  | { readonly allowed: false; readonly reason: "quota" | "cooldown"; readonly retryAtMs?: number }

export declare function createPressure(account: string): PressureState
export declare function updatePressure(state: PressureState, event: PressureEvent): PressureState
export declare function checkPressure(state: PressureState, facts: PressureFacts): PressureDecision
