import type { Connection } from "./sqlite.js"

export interface McpIdentity {
  readonly scope: string
  readonly principal: string
  readonly server: string
  readonly generation: number
}

export interface McpCapabilities {
  readonly version: "2026-07-28" | "2025-11-25"
  readonly tools: boolean
  readonly resources: boolean
  readonly tasks: boolean
}

export interface McpCall {
  readonly operation: string
  readonly context: string
  readonly message: string
  readonly tool: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export interface McpToolResult {
  readonly content: readonly { readonly type: string; readonly [key: string]: unknown }[]
  readonly structuredContent?: Readonly<Record<string, unknown>>
  readonly isError?: boolean
}

export interface McpResourceResult {
  readonly contents: readonly ({ readonly uri: string; readonly mimeType?: string } & (
    | { readonly text: string; readonly blob?: never }
    | { readonly blob: string; readonly text?: never }
  ))[]
}

interface TaskHeader {
  readonly taskId: string
  readonly createdAt: string
  readonly lastUpdatedAt: string
  readonly ttlMs: number | null
  readonly pollIntervalMs?: number
  readonly statusMessage?: string
}
type TaskBody =
  | { readonly status: "working" | "cancelled" }
  | { readonly status: "input_required"; readonly inputRequests: Readonly<Record<string, {
    readonly method: "elicitation/create"; readonly params: Readonly<Record<string, unknown>>
  }>> }
  | { readonly status: "completed"; readonly result: McpToolResult }
  | { readonly status: "failed"; readonly error: { readonly code: number; readonly message: string } }

export type McpAnswer = { readonly action: "decline" | "cancel" } | {
  readonly action: "accept"
  readonly content: Readonly<Record<string, string | number | boolean | readonly string[]>>
}

interface Receipt extends Pick<McpCall, "operation" | "context" | "message"> {
  readonly requestId: string
  readonly version: McpCapabilities["version"]
}

export type McpReceipt = Receipt & (
  | { readonly kind: "unknown" }
  | { readonly kind: "expired"; readonly taskId: string }
  | { readonly kind: "result" | "tool_error"; readonly result: McpToolResult }
  | { readonly kind: "task"; readonly cancellation?: "requested" | "acknowledged" } & (
    | { readonly detailed: false; readonly task: TaskHeader & { readonly status: TaskBody["status"] } }
    | { readonly detailed: true; readonly task: TaskHeader & TaskBody }
  )
)

export interface McpClient {
  discover(): Promise<McpCapabilities>
  capabilities(): McpCapabilities
  call(input: McpCall): Promise<McpReceipt>
  readResource(uri: string): Promise<McpResourceResult>
  get(operation: string): Promise<McpReceipt>
  answer(operation: string, taskId: string, key: string, reply: McpAnswer): Promise<McpReceipt>
  cancel(operation: string, taskId: string): Promise<McpReceipt>
  close(): void
}

export interface McpStdio {
  readonly stdout: AsyncIterable<Uint8Array>
  readonly stdin: {
    write(data: string, callback?: (error?: Error | null) => void): boolean
    on(event: "error", callback: (error: Error) => void): unknown
  }
}

export interface McpOptions {
  readonly identity: McpIdentity
  authorize(identity: McpIdentity, method: string, target: string): boolean
  readonly timeoutMs?: number
  readonly allowLegacy?: boolean
}

export declare function connectMcp(db: Connection, channel: McpStdio, options: McpOptions): Promise<McpClient>
