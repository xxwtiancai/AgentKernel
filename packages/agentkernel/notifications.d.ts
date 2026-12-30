import type { Facts } from "./domain.js"
import type { Identity } from "./membership.js"
import type { Connection, SQLiteOptions } from "./sqlite.js"

export interface NoticeDevice {
  readonly installation: string
  readonly generation: number
}
export interface NoticeRoute {
  readonly task: string
  readonly attempt: string
  readonly pane: string
  readonly instance: string
}
export interface NoticeBinding {
  readonly recipient: Readonly<Identity>
  readonly device: NoticeDevice
  readonly generation: number
  readonly policy: string
  readonly namespace: string
}
export type NoticeLink = NoticeBinding & { readonly message: string } & (
  | { readonly task?: never; readonly attempt?: never; readonly route?: never }
  | { readonly task: string; readonly attempt: string; readonly route?: NoticeRoute }
)
export type NoticeAction =
  | { readonly kind: "display"; readonly request: string; readonly links: readonly NoticeLink[] }
  | { readonly kind: "focus"; readonly request: string; readonly link: NoticeLink }

export interface NoticeSettings extends NoticeBinding {
  readonly revision: number
  readonly muted: boolean
}
export type NoticePermission = "view" | "notify" | "mark" | "focus" | "mute"
export interface NotificationAccess {
  readonly device: NoticeDevice
  readonly facts: Facts
  readonly permissions: readonly NoticePermission[]
  readonly connected: boolean
  readonly consent: boolean
  /** Authorized destinations in the current workspace and device layout. */
  readonly routes: readonly NoticeRoute[]
}
export interface NotificationOptions {
  readonly store?: SQLiteOptions
  readonly batchSize: number
  readonly intervalMs: number
  readonly current: () => NotificationAccess
  /** Read an immutable device receipt by reference, independently of the request. */
  readonly verify: (reference: string) => { readonly action: NoticeAction; readonly outcome: "applied" | "rejected" } | undefined
}
export interface Notifications {
  view(): {
    readonly settings: NoticeSettings
    readonly unread: readonly NoticeLink[]
    readonly pending: readonly string[]
    readonly nextAtMs: number
  }
  mute(expected: NoticeSettings, muted: boolean): "applied" | "duplicate"
  mark(links: readonly NoticeLink[]): "applied" | "duplicate"
  take(request: string): Extract<NoticeAction, { kind: "display" }> | undefined
  focus(request: string, link: NoticeLink): Extract<NoticeAction, { kind: "focus" }> | undefined
  /** Read the original pending intent for verification only. Never dispatch it again. */
  inspect(request: string): NoticeAction | undefined
  record(request: string, reference: string): "applied" | "rejected" | "duplicate" | "unknown" | "stale"
  close(): void
}
export declare function openNotifications(db: Connection, scope: string, options: NotificationOptions): Notifications
