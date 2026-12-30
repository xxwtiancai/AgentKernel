import type { Connection } from "./sqlite.js"
import type { WorkflowEnding, WorkflowRouteStep } from "./routing.js"

export type FlowFields = Readonly<Record<string, "string" | "number" | "boolean">>

export interface FlowStep extends WorkflowRouteStep {
  readonly worker: string
  readonly items?: readonly string[]
  readonly approval?: boolean
  readonly resultFields?: FlowFields
}

export interface FlowDefinition {
  readonly id: string
  readonly version: string
  readonly initial: string
  readonly states: Readonly<Record<string, FlowStep>>
  readonly inputFields?: FlowFields
}

export interface FlowStart {
  readonly id: string
  readonly workflow: string
  readonly version: string
  readonly input: unknown
}

export interface FlowAddress {
  readonly scope: string
  readonly run: string
  readonly workflow: string
  readonly version: string
  readonly state: string
  readonly visit: number
  readonly item: string
}

export interface FlowActor {
  readonly principal: string
  readonly instance: string
  readonly generation: number
  readonly authorized: boolean
  readonly human?: boolean
}

export interface FlowTicket {
  readonly step: FlowAddress
  readonly key: string
}

export interface FlowReport {
  readonly ending: WorkflowEnding
  readonly output?: unknown
  readonly redo?: readonly string[]
}

export interface FlowSnapshot extends FlowStart {
  readonly status: "active" | "done" | "failed" | "cancelled"
  readonly reason?: string
  readonly pending: readonly FlowAddress[]
  readonly inflight: readonly FlowAddress[]
  readonly outputs: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

export interface FlowStore {
  define(definition: FlowDefinition): "applied" | "duplicate"
  start(input: FlowStart): "applied" | "duplicate"
  read(run: string): FlowSnapshot
  claim(step: FlowAddress, identity: FlowActor): FlowTicket | undefined
  lookup(step: FlowAddress, identity: FlowActor): FlowTicket | undefined
  reconcile(ticket: FlowTicket, evidence: "unknown" | "not-started",
    identity: FlowActor): "held" | "released"
  watermark(): FlowPosition
  complete(ticket: FlowTicket, report: FlowReport, identity: FlowActor): "applied" | "duplicate"
  cancel(run: string, reason: string): "applied" | "duplicate"
}

export interface FlowPosition {
  readonly generation: number
  readonly revision: number
}

export interface FlowOptions {
  readonly authority?: () => FlowPosition
  readonly verifyNonexecution?: (ticket: FlowTicket) => boolean
}

export declare function openFlows(db: Connection, scope: string, options?: FlowOptions): FlowStore
