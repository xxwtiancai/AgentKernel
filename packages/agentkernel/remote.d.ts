import type { Connection } from "./sqlite.js"
import type { EnvironmentKey, RemoteAuthority, RemoteObservation, RemoteOperation } from "./placement.js"

export interface RemoteInbox {
  accept(operation: RemoteOperation, input: Uint8Array): { task: string; duplicate: boolean }
  claim(operation: RemoteOperation): { task: string; key: string; input: Uint8Array } | undefined
  started(operation: RemoteOperation, task: string): boolean
  complete(operation: RemoteOperation, task: string, output: Uint8Array): "applied" | "duplicate"
  inspect(operation: RemoteOperation): { observation: RemoteObservation; output?: Uint8Array; digest?: string }
}

export declare function openRemoteInbox(db: Connection, target: EnvironmentKey,
  current: () => RemoteAuthority): RemoteInbox
