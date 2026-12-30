declare module "node:child_process" {
  export interface ChildProcess {
    readonly pid?: number
    readonly connected: boolean
    on(event: "message", callback: (message: unknown) => void): this
    on(event: "error" | "disconnect", callback: () => void): this
    once(event: "close", callback: (code: number | null, signal: string | null) => void): this
    kill(signal: "SIGTERM" | "SIGKILL"): boolean
    send(message: object, callback: (error: Error | null) => void): boolean
  }
  export function fork(file: string, args: readonly string[], options: {
    env: Record<string, string>
    execArgv: string[]
    stdio: ("ignore" | "ipc")[]
  }): ChildProcess
}

declare module "node:crypto" {
  export function randomUUID(): string
}

declare module "node:path" {
  export function isAbsolute(file: string): boolean
}

declare module "node:http" {
  export function get(options: {
    host: string
    port: number
    path: string
    agent: false
    signal: AbortSignal
  }, callback: (response: {
    statusCode?: number
    headers: Record<string, string | string[] | undefined>
    destroy(): void
  }) => void): {
    once(event: "error", callback: (error: { code?: string }) => void): void
  }
}

declare module "node:process" {
  const worker: {
    env: Record<string, string | undefined>
    allowedNodeEnvironmentFlags: ReadonlySet<string>
    permission?: object
    connected: boolean
    on(event: "message", callback: (message: unknown) => void): void
    once(event: "disconnect", callback: () => void): void
    send(message: object, callback?: (error: Error | null) => void): boolean
    disconnect(): void
  }
  export default worker
}
