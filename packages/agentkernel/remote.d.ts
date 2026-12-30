import type { Connection } from "./sqlite.js"
import type { EnvironmentKey, RemoteAuthority, RemoteObservation, RemoteOperation } from "./placement.js"

export interface RemoteClaim {
  readonly task: string
  readonly key: string
  readonly input: Uint8Array
  started(): boolean
  complete(output: Uint8Array): "applied" | "duplicate"
}

export interface RemoteInbox {
  accept(operation: RemoteOperation, input: Uint8Array, expectedGeneration?: number): { task: string; duplicate: boolean }
  claim(operation: RemoteOperation, expectedGeneration?: number): RemoteClaim | undefined
  started(operation: RemoteOperation, task: string): boolean
  complete(operation: RemoteOperation, task: string, output: Uint8Array): "applied" | "duplicate"
  inspect(operation: RemoteOperation, expectedGeneration?: number): {
    observation: RemoteObservation; output?: Uint8Array; digest?: string
  }
}

export declare function openRemoteInbox(db: Connection, target: EnvironmentKey,
  current: () => RemoteAuthority): RemoteInbox
