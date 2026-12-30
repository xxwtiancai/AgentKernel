declare module "node:child_process" {
  interface Reader {
    on(event: "data", callback: (chunk: Uint8Array) => void): void
    on(event: "error", callback: (error: Error) => void): void
    destroy(): void
  }
  export function spawn(executable: string, args: readonly string[], options: {
    cwd: string
    env: Record<string, string>
    shell: false
    stdio: ["pipe", "pipe", "pipe"]
  }): {
    readonly pid?: number
    readonly stdin: {
      write(data: string): boolean
      end(data: string): void
      on(event: "error", callback: (error: Error) => void): void
      destroy(): void
    }
    readonly stdout: Reader
    readonly stderr: Reader
    on(event: "error", callback: (error: Error) => void): void
    once(event: "close", callback: (code: number | null, signal: string | null) => void): void
    kill(signal: "SIGKILL" | "SIGTERM"): boolean
  }
}
declare module "node:crypto" {
  export function randomUUID(): string
}
declare module "node:path" {
  export function isAbsolute(path: string): boolean
}
declare module "node:process" {
  export const platform: string
}
