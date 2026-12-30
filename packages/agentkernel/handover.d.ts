import type { Connection } from "./sqlite.js"
import type { EnvironmentKey, RemoteOperation } from "./placement.js"
import type { NumberedItem, StreamItem } from "./stream.js"

export interface HandoverOrigin {
  readonly operation: RemoteOperation
  readonly remoteTask: string
}

export interface SessionWriter {
  readonly target: EnvironmentKey
  readonly session: string
  readonly connectionGeneration: number
}

export interface SessionMove {
  readonly id: string
  readonly epoch: number
  readonly source: SessionWriter
  readonly destination: SessionWriter
}

export interface HandoverTicket extends SessionMove {
  readonly origin: HandoverOrigin
  readonly through: number
}

export interface HandoverPacket {
  readonly ticket: HandoverTicket
  readonly entry: NumberedItem
}

export interface HandoverAuthority {
  readonly authorized: boolean
  /** The live host confirms this is the single authoritative database. */
  readonly authoritative: boolean
  readonly origin: HandoverOrigin
  readonly actor: SessionWriter
  /** The host approved this exact transfer independently of any received packet. */
  readonly move?: SessionMove
  readonly sourceFenced?: boolean
  /** The host authorizes removal of this withdrawn ticket's staging data only. */
  readonly cleanupApproved?: boolean
  readonly workspaceRead?: boolean
  readonly subscriptionConfirmed?: boolean
}

export interface SessionReceipt {
  readonly kind: "activated" | "withdrawn"
  readonly epoch: number
  readonly writer: SessionWriter
}

export type SessionPosition =
  | { readonly kind: "active"; readonly epoch: number; readonly writer: SessionWriter; readonly through: number }
  | { readonly kind: "importing"; readonly ticket: HandoverTicket }

export interface SessionHandover {
  register(): "applied" | "duplicate"
  inspect(): SessionPosition
  write(epoch: number, item: StreamItem,
    apply: (entry: NumberedItem, writer: SessionWriter) => boolean): "applied" | "duplicate"
  prepare(move: SessionMove): HandoverTicket
  export(ticket: HandoverTicket, sequence: number): HandoverPacket
  stage(packet: HandoverPacket, store: (entry: NumberedItem) => boolean): "applied" | "duplicate"
  position(ticket: HandoverTicket): number
  activate(ticket: HandoverTicket, switchWriter: (writer: SessionWriter) => boolean): SessionReceipt
  withdraw(ticket: HandoverTicket): SessionReceipt
  cleanup(ticket: HandoverTicket, clear: (ticket: HandoverTicket) => boolean): "applied" | "duplicate"
}

export declare function openHandover(db: Connection, origin: HandoverOrigin,
  current: () => HandoverAuthority): SessionHandover
