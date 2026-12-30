import type { Connection } from "./sqlite.js"
import type { ProcessBinding, ProcessReceipt } from "./process.js"

export interface TerminalAddress extends Omit<ProcessBinding, "requestId"> {
  readonly workspace: string
  readonly pane: string
  readonly instance: string
  readonly generation: number
}
export interface TerminalAccess {
  readonly authorized: boolean
  readonly terminal: TerminalAddress
  readonly actor: string
  readonly connection: string
  readonly lease: number
  readonly sizeVersion: number
  readonly permissions: readonly ("read" | "start" | "input" | "release")[]
}
export interface TerminalOptions {
  readonly terminal: TerminalAddress
  /** Absolute path to a trusted Node program chosen by the host. */
  readonly worker: string
  readonly cwd: string
  readonly input: unknown
  readonly choices: readonly string[]
  readonly timeoutMs?: number
  readonly capacity?: number
  readonly retain?: number
}
export interface TerminalInput {
  readonly id: string
  readonly sequence: number
  readonly choice: string
}
export interface TerminalCursor {
  readonly terminal: string
  readonly sizeVersion: number
  readonly through: number
}
export interface TerminalHistory {
  /** Sequential reservations, local transport submissions, and explicit worker receipts. */
  readonly input: {
    readonly reservedThrough: number
    readonly submittedThrough: number
    readonly acknowledgedThrough: number
  }
  readonly cursor: TerminalCursor
  readonly first: number
  readonly entries: readonly {
    readonly offset: number
    readonly kind: "queued" | "progress" | "result"
    readonly value: unknown
  }[]
  readonly receipt: ProcessReceipt | null
}
export interface TerminalView {
  history(after?: TerminalCursor): TerminalHistory
  send(input: TerminalInput): "queued" | "duplicate"
  detach(): void
}
export interface Terminal {
  start(): Promise<ProcessReceipt>
  attach(): TerminalView
  history(after?: TerminalCursor): TerminalHistory
  release(): Promise<void>
}
export declare function openTerminal(db: Connection, options: TerminalOptions, current: () => TerminalAccess): Terminal
