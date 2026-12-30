/// <reference path="./artifact-node.d.ts" />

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
  export function linkSync(source: string, destination: string): void
  export function readFileSync(path: string, options: { flag: number }): Uint8Array
  export function writeFileSync(path: string, data: string, options: { mode: number; flag: number }): void
}
