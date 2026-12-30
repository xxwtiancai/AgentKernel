import type { FlowActor, FlowAddress, FlowPosition, FlowStore, FlowTicket } from "./flows.js"
import type { ProcessReceipt, ProcessSession } from "./process.js"

export interface FlowPreflightOptions {
  readonly command: ProcessSession
  readonly current: () => FlowActor
  readonly outerTimeoutMs: number
  readonly stopWaitMs?: number
  /** Synchronously persist the committed watermark before returning true. */
  readonly protect?: (position: FlowPosition) => boolean
}

export type FlowPreflightResult =
  | { readonly status: "unavailable" }
  | { readonly status: "passed" | "skipped_precheck" | "dispatch_failed" | "unknown"
      readonly ticket: FlowTicket
      readonly receipt: ProcessReceipt | null }

export declare function runFlowPreflight(flows: FlowStore, step: FlowAddress,
  options: FlowPreflightOptions): Promise<FlowPreflightResult>
