declare module "node:child_process" {
  export function spawn(executable: string, args: readonly string[], options: {
    cwd: string
    env: Record<string, string>
    shell: false
    detached: true
    stdio: ["ignore", "pipe", "pipe"]
  }): {
    readonly pid?: number
    readonly stdout: Reader
    readonly stderr: Reader
    once(event: "error", callback: (error: Error) => void): void
    once(event: "close", callback: (code: number | null, signal: string | null) => void): void
    readonly exitCode: number | null
    readonly signalCode: string | null
  }
}
declare module "node:path" {
  export function dirname(path: string): string
  export function join(...path: string[]): string
}
declare module "node:fs" {
  export function mkdtempSync(prefix: string): string
  export function mkdirSync(path: string, options: { mode: number, recursive?: boolean }): void
  export function readdirSync(path: string): string[]
  export function realpathSync(path: string): string
  export function writeFileSync(path: string, data: string, options: { flag: "wx", mode: number }): void
  export function rmSync(path: string, options: { recursive: true, force: true }): void
}
declare module "node:process" {
  export const execPath: string
  export function kill(pid: number, signal: "SIGKILL"): boolean
}
