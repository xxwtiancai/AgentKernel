/// <reference path="./artifact-node.d.ts" />

declare module "node:buffer" {
  export const Buffer: {
    from(value: string): Uint8Array
    concat(parts: readonly Uint8Array[]): Uint8Array
    compare(a: Uint8Array, b: Uint8Array): number
  }
  export function isUtf8(value: Uint8Array): boolean
}

declare module "node:fs" {
  interface Stat { readonly size: number | bigint }
  export const constants: {
    readonly O_SYNC: number
    readonly O_CREAT: number
    readonly O_EXCL: number
    readonly O_WRONLY: number
    readonly O_RDONLY: number
    readonly O_NOFOLLOW: number
    readonly O_NONBLOCK: number
  }
  export function readdirSync(path: string, options: { encoding: "buffer"; withFileTypes: true }):
    { readonly name: Uint8Array; isDirectory(): boolean }[]
  export function lstatSync(path: string | Uint8Array, options: { bigint: true; throwIfNoEntry: false }):
    (Stat & { dev: bigint; ino: bigint; birthtimeNs: bigint; nlink: bigint }) | undefined
  export function linkSync(source: string | Uint8Array, destination: string | Uint8Array): void
  export function unlinkSync(path: Uint8Array): void
  export function readFileSync(path: string | Uint8Array, options: { flag: number }): Uint8Array
  export function writeFileSync(path: string, data: string, options: { mode: number; flag: number }): void
}
