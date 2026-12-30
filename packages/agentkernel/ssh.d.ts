import type { EnvironmentKey, RemoteOperation, RemoteAuthority, RemoteObservation } from "./placement.js"
import type { RemoteInbox } from "./remote.js"

export interface SshEndpoint {
  readonly address: string
  readonly port: number
  readonly user: string
  readonly identityFile: string
  readonly knownHostsFile: string
  readonly target: EnvironmentKey
  readonly timeoutMs?: number
}

export type SshReply =
  | { readonly kind: "unknown" }
  | { readonly kind: "observed"; readonly observation: RemoteObservation; readonly output?: Uint8Array; readonly digest?: string }

export interface SshInboxClient {
  submit(operation: RemoteOperation, input: Uint8Array): Promise<SshReply>
  inspect(operation: RemoteOperation): Promise<SshReply>
}

export declare function connectSsh(endpoint: SshEndpoint, current: () => RemoteAuthority): SshInboxClient
export declare function serveSshRequest(
  packet: string,
  inbox: RemoteInbox,
  authority: RemoteAuthority,
  execute: (input: Uint8Array, task: string, markStarted: () => boolean) => Uint8Array | Promise<Uint8Array>,
): Promise<string>
