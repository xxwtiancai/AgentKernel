import type { Session } from "./agents.js"

export interface ProcessOptions {
  readonly id: string
  readonly command: string
  readonly args?: readonly string[]
  readonly cwd: string
  readonly env?: Partial<Record<"LANG" | "LC_ALL" | "TERM" | "TZ", string>>
  readonly transport?: "pipe" | "terminal"
  /** Host-only PTY support. The initial request precedes all further bound input frames. */
  readonly interactive?: {
    authorize(): boolean
    /** Reserve synchronously after authorization. Returning false skips a duplicate write. */
    attach(binding: ProcessBinding, write: (input: unknown, reserve?: () => boolean) => void): void
  }
  readonly maxOutputBytes?: number
  readonly timeoutMs?: number
  readonly graceMs?: number
}

export interface ProcessBinding {
  readonly requestId: string
  readonly sessionId: string
  readonly taskId: string
  readonly rootTaskId: string
  readonly attemptId: string
  readonly grant: string
  readonly scope: string
}

export interface ProcessRequest {
  readonly binding: ProcessBinding
  readonly input: unknown
}

export interface ProcessReply {
  readonly binding: ProcessBinding
  readonly kind: "progress" | "result" | "failed"
  readonly value: unknown
}

export interface ProcessReceipt {
  readonly binding: ProcessBinding
  readonly transport: "pipe" | "terminal"
  readonly pid: number | null
  readonly status: "running" | "succeeded" | "failed" | "stopped" | "unknown"
  readonly exit: { readonly code: number | null; readonly signal: string | null } | null
  readonly reason?: string
}

export interface ProcessSession extends Session<unknown, Promise<unknown>> {
  readonly capabilities: {
    readonly transport: "pipe" | "terminal"
    readonly protocol: "agentkernel-json/1"
    readonly cancel: "direct" | "request"
    readonly tools: false
    readonly resume: false
    readonly result: "bound-reply-and-exit"
  }
  /** The optional cutoff uses performance.now() in this process. It controls the first launch only. */
  run(input: unknown, context: Parameters<Session<unknown, Promise<unknown>>["run"]>[1],
    launchBeforeMs?: number): Promise<unknown>
  inspect(grant: string): ProcessReceipt | undefined
  close(): Promise<void>
}

export declare function createProcessSession(options: ProcessOptions): ProcessSession
