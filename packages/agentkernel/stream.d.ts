import type { Connection } from "./sqlite.js"

export interface StreamBinding {
  readonly scope: string
  readonly source: string
  readonly partition: string
  readonly run: string
  readonly recipient: string
  readonly generation: number
  readonly protocol: "dense" | "sparse" | "opaque"
}

export interface StreamItem {
  readonly id: string
  readonly value: unknown
}

export interface NumberedItem extends StreamItem {
  readonly sequence: number
}

export type StreamPage =
  | { readonly kind: "page"; readonly after: number; readonly next: number; readonly items: readonly NumberedItem[] }
  | { readonly kind: "replacement"; readonly after: number; readonly replaces: readonly number[]; readonly item: NumberedItem }
  | { readonly kind: "cursor"; readonly after: string | null; readonly next: string; readonly items: readonly StreamItem[] }

export type StreamInput = ({ readonly kind: "item" } & NumberedItem) | StreamPage
export type StreamPosition = number | string | null

export interface StreamAuthority {
  readonly principal: "@host"
  readonly authorized: true
  readonly stream: StreamBinding
  /** An independent expected committed position, when the source can verify one. */
  readonly expected?: StreamPosition
  /** Supplied by the host after validating the complete source page or replacement relation. */
  readonly proof?: { readonly stream: StreamBinding; readonly page: StreamPage }
}

export interface StreamResult {
  readonly outcome: "applied" | "buffered" | "duplicate" | "rescan" | "stale"
  readonly position: StreamPosition
  readonly applied: number
}

export interface DeliveryStream {
  /** Only committed positions may be acknowledged to the source. */
  read(authority: StreamAuthority): StreamPosition
  /** Return true only after processing each input synchronously in this same SQLite transaction. */
  commit(input: StreamInput, authority: StreamAuthority, apply: (item: NumberedItem | StreamItem) => boolean): StreamResult
}

export declare function openStream(db: Connection, binding: StreamBinding): DeliveryStream
