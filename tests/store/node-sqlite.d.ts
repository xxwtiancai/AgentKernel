// CI uses only the built-in module. This declaration stays outside the package.
declare module "node:crypto" {
  interface Hash {
    update(data: string | Uint8Array): Hash
    digest(encoding: "hex"): string
  }
  export function createHash(algorithm: "sha256"): Hash
}

declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string)
    readonly isTransaction: boolean
    close(): void
    exec(sql: string): void
    prepare(sql: string): {
      get(...args: (string | number)[]): Record<string, unknown> | undefined
      all(...args: (string | number)[]): Record<string, unknown>[]
      run(...args: (string | number | Uint8Array)[]): { changes: number | bigint }
    }
  }
}
