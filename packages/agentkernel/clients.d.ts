import type { Session } from "./agents.js"

export type CliName = "pi" | "opencode" | "gemini"
export interface ClientProfile {
  readonly client: CliName
  readonly version: string
  readonly transport: "chat-completions" | "generate-content"
  readonly turns: 1
  readonly input: "text"
  readonly tools: false
  readonly resume: false
  readonly cancel: "interrupt"
  readonly receipt: "final-and-exit"
}
export interface CliFormat {
  readonly client: CliName
  readonly model: string
  readonly instruction: string
}
export interface CliOptions extends CliFormat {
  readonly id: string
  readonly binary: string
  readonly root: string
  readonly endpoint: string
  readonly timeoutMs?: number
  readonly observe?: (event: Readonly<Record<string, unknown>>) => void
}
export interface CliResult {
  readonly session: string
  readonly text: string
  readonly message?: string
  readonly system?: string
  readonly inputTokens?: number
  readonly outputTokens?: number
}
export interface CliSession extends Session<string, Promise<CliResult>> {
  readonly profile: ClientProfile
  close(): Promise<void>
}
export declare function clientProfile(client: CliName): ClientProfile
export declare function readCliResult(options: CliFormat, events: readonly unknown[], prompt: string): CliResult
export declare function createCliSession(options: CliOptions): CliSession
export declare function cliFailure(stdout: string, stderr: string): string
export declare function openCodeConfig(url: string, model: string, instruction: string): Record<string, unknown>
