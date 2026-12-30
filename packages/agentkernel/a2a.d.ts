import type { Connection } from "./sqlite.js"

export interface A2ABinding {
  readonly scope: string
  readonly principal: string
  readonly endpoint: string
  readonly instance: string
  readonly generation: number
}

export type A2AAction = "discover" | "send" | "read" | "cancel" | "input" | "authorization" | "rework"

export interface A2AOptions extends A2ABinding {
  readonly timeoutMs?: number
  readonly access: (query: A2ABinding & { readonly action: A2AAction; readonly operation?: string
    readonly taskId?: string }) => { readonly authorized: boolean; readonly authorization?: string }
}

export type A2AState = "TASK_STATE_SUBMITTED" | "TASK_STATE_WORKING" | "TASK_STATE_COMPLETED" |
  "TASK_STATE_FAILED" | "TASK_STATE_CANCELED" | "TASK_STATE_INPUT_REQUIRED" |
  "TASK_STATE_REJECTED" | "TASK_STATE_AUTH_REQUIRED"

export type A2APart = { readonly text: string } | { readonly data: unknown } |
  { readonly raw: string } | { readonly url: string }

export interface A2AMessage {
  readonly messageId: string
  readonly contextId: string
  readonly taskId?: string
  readonly role: "ROLE_AGENT"
  readonly parts: readonly A2APart[]
}

export interface A2ATask {
  readonly id: string
  readonly contextId: string
  readonly status: { readonly state: A2AState; readonly message?: A2AMessage }
  readonly artifacts?: readonly { readonly artifactId: string; readonly parts: readonly A2APart[] }[]
}

export type A2AResult =
  | { readonly kind: "message"; readonly message: A2AMessage }
  | { readonly kind: "task"; readonly task: A2ATask }
  | { readonly kind: "unknown"; readonly operation: string; readonly taskId?: string; readonly contextId?: string }

export type A2ASend = { readonly id: string; readonly text: string } & (
  | { readonly kind: "send"; readonly contextId?: string }
  | { readonly kind: "input" | "authorization"; readonly operation: string }
  | { readonly kind: "rework"; readonly operation: string; readonly artifactId: string }
)

export interface A2AClient {
  discover(): Promise<{ version: "1.0"; binding: "HTTP+JSON"; streaming: boolean }>
  send(request: A2ASend, options?: { readonly stream?: boolean; readonly signal?: AbortSignal
    readonly onEvent?: (event: Readonly<Record<string, unknown>>) => void }): Promise<A2AResult>
  read(operation: string): A2AResult
  refresh(operation: string, signal?: AbortSignal): Promise<A2AResult>
  cancel(operation: string, signal?: AbortSignal): Promise<A2AResult>
}

export declare function openA2A(db: Connection, options: A2AOptions): A2AClient
