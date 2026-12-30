export type WorkflowTarget =
  | { readonly next: string; readonly terminal?: never }
  | { readonly terminal: "done" | "failed" | "cancelled"; readonly next?: never
      readonly reason?: string; readonly outputs?: Readonly<Record<string, unknown>> }

export type WorkflowEnding =
  | { readonly outcome: string; readonly engineResult?: never }
  | { readonly engineResult: "error" | "timed_out" | "skipped" | "max_loops_exceeded"; readonly outcome?: never }

export interface WorkflowRouteStep {
  readonly id: string
  readonly on: Readonly<Record<string, WorkflowTarget>>
  readonly onTimeout?: WorkflowTarget
  readonly onError?: WorkflowTarget
  readonly onSkipped?: WorkflowTarget
  readonly maxLoops?: number
  readonly onMaxLoopsExceeded?: WorkflowTarget
}
export type WorkflowRoutes = Readonly<Record<string, WorkflowRouteStep>>
export type WorkflowTransition =
  | { readonly kind: "next"; readonly stateId: string }
  | { readonly kind: "terminal"; readonly target: Extract<WorkflowTarget, { terminal: string }> }
  | { readonly kind: "unhandled"; readonly reason: string }

export declare function resolveTransition(states: WorkflowRoutes, currentStateId: string,
  ending: WorkflowEnding, loopCounts?: Readonly<Record<string, number>>): WorkflowTransition
