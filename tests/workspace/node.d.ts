/// <reference path="../store/node-sqlite.d.ts" />

declare module "node:crypto" {
  interface Hash {
    update(data: string | Uint8Array): Hash
  }
  export function randomUUID(): string
}

declare module "node:process" {
  export const env: Record<string, string | undefined>
  export function getuid(): number
}

declare module "node:child_process" {
  export function spawnSync(command: string, args: string[], options: {
    cwd: string
    input?: string
    timeout: number
    maxBuffer: number
    env: Record<string, string | undefined>
  }): { status: number | null; error?: Error; stdout: Uint8Array }
}

declare module "node:path" {
  export const sep: string
  export function isAbsolute(path: string): boolean
  export function resolve(...parts: string[]): string
  export function dirname(path: string): string
  export function join(...parts: string[]): string
}

declare module "node:fs" {
  interface Stat {
    isFile(): boolean
    isDirectory(): boolean
    uid: number
    mode: number
  }
  export function existsSync(path: string): boolean
  export function lstatSync(path: string): Stat
  export function lstatSync(path: string, options: { throwIfNoEntry: false }): Stat | undefined
  export function lstatSync(path: string, options: { bigint: true; throwIfNoEntry: false }):
    (Stat & { dev: bigint; ino: bigint; birthtimeNs: bigint }) | undefined
  export function mkdirSync(path: string, options: { mode: number }): void
  export function readdirSync(path: string): string[]
  export function readFileSync(path: string, encoding: "utf8"): string
  export function realpathSync(path: string): string
}
