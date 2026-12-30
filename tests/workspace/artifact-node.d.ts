/// <reference path="./node.d.ts" />

declare module "node:fs" {
  export function lstatSync(path: string, options: { bigint: true; throwIfNoEntry: false }):
    (Stat & { dev: bigint; ino: bigint; birthtimeNs: bigint; nlink: bigint }) | undefined
  export function readFileSync(path: string): Uint8Array
  export function writeFileSync(path: string, data: Uint8Array, options: {flag: "wx"; mode: number; flush: true}): void
  export function unlinkSync(path: string): void
}
