import type { Connection } from "./sqlite.js"

export interface CallbackBinding {
  readonly scope: string
  readonly principal: string
  readonly endpoint: string
  readonly instance: string
  readonly generation: number
}

export interface CallbackRef {
  readonly requestId: string
  readonly contextId: string
  readonly executionId: string
  readonly messageId: string
}

export interface CallbackMessage extends CallbackRef {
  readonly payload: unknown
}

export type CallbackAction = "discover" | "deliver" | "query"

export interface CallbackOptions extends CallbackBinding {
  readonly timeoutMs?: number
  readonly access: (query: CallbackBinding & { readonly action: CallbackAction; readonly ref?: CallbackRef }) =>
    { readonly authorized: boolean; readonly authorization?: string }
}

export type CallbackReceipt = CallbackRef & {
  readonly version: 1
  readonly binding: CallbackBinding
  readonly digest: string
} & (
  | { readonly kind: "unknown" }
  | { readonly kind: "accepted"; readonly result: unknown }
)

export interface CallbackClient {
  discover(): Promise<{ readonly version: 1 }>
  deliver(message: CallbackMessage): Promise<CallbackReceipt>
  query(requestId: string): Promise<CallbackReceipt>
  read(requestId: string): CallbackReceipt
}

export type CallbackAuthority = CallbackBinding & {
  readonly authorized: boolean
} & (
  | { readonly action: "discover" }
  | { readonly action: "deliver" | "query"; readonly ref: CallbackRef }
)

export interface CallbackReceiver {
  handle(frame: unknown, authority: CallbackAuthority): unknown
}

export declare function openCallbacks(db: Connection, options: CallbackOptions): CallbackClient
export declare function openCallbackReceiver(db: Connection, binding: CallbackBinding,
  apply: (message: CallbackMessage) => unknown): CallbackReceiver
