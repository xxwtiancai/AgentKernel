import type { Identity } from "./membership.js"
import type { Connection } from "./sqlite.js"

export interface ArtifactVersion {
  readonly id: string
  readonly version: number
  readonly mediaType: string
  readonly expiresAtMs: number
  readonly source: { readonly run: string; readonly task: string; readonly attempt: string; readonly revision: string }
}

export interface ArtifactRef extends ArtifactVersion {
  readonly owner: Readonly<Identity>
  readonly sha256: string
  readonly size: number
}

export interface ArtifactDelivery {
  readonly destination: Readonly<Identity>
  readonly purpose: string
  readonly mode: "bytes" | "file" | "upload"
}

export interface ArtifactGrant extends ArtifactDelivery {
  readonly id: string
  readonly ref: ArtifactRef
  readonly expiresAtMs: number
}

export interface ArtifactAccess {
  readonly identity: Readonly<Identity>
  readonly authorized: boolean
  readonly nowMs: number
  readonly maxBytes: number
  readonly maxTotalBytes: number
  readonly mediaTypes: readonly string[]
  readonly routes: readonly ArtifactDelivery[]
  readonly verifyNonexecution?: (grant: ArtifactGrant) => boolean
}

export interface ArtifactReceipt {
  readonly transfer: string
  readonly binding: string
  readonly sha256: string
  readonly size: number
  readonly handle: string
}

export interface ArtifactPort {
  accept(grant: ArtifactGrant, payload: Uint8Array): ArtifactReceipt | Promise<ArtifactReceipt>
  inspect(grant: ArtifactGrant): ArtifactReceipt | undefined | Promise<ArtifactReceipt | undefined>
}

export interface ArtifactStore {
  publish(spec: ArtifactVersion, data: Uint8Array): ArtifactRef
  grant(request: string, ref: ArtifactRef, route: ArtifactDelivery, expiresAtMs: number): ArtifactGrant
  revoke(grant: ArtifactGrant): boolean
  retryUnsent(grant: ArtifactGrant): boolean
  check(grant: ArtifactGrant): void
  deliver(grant: ArtifactGrant, port: ArtifactPort): Promise<
    { readonly status: "accepted"; readonly receipt: ArtifactReceipt } |
    { readonly status: "unknown" }>
}

export type ArtifactContent =
  | { readonly mode: "bytes"; readonly bytes: Uint8Array }
  | { readonly mode: "file"; readonly file: string }
  | { readonly mode: "upload"; readonly handle: string }

export interface ArtifactReceiver extends ArtifactPort {
  accept(grant: ArtifactGrant, payload: Uint8Array): ArtifactReceipt
  inspect(grant: ArtifactGrant): ArtifactReceipt | undefined
  use<T>(grant: ArtifactGrant, consume: (content: ArtifactContent) => T | PromiseLike<T>): Promise<T>
  fetch(grant: ArtifactGrant, handle: string): Uint8Array
}

export declare function openArtifacts(db: Connection, scope: string, current: () => ArtifactAccess): ArtifactStore
export declare function openArtifactReceiver(db: Connection, scope: string,
  current: () => ArtifactAccess & { readonly grant: ArtifactGrant }, directory?: string): ArtifactReceiver
