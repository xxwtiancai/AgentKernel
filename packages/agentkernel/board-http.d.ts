import type { Board, BoardActor, BoardCard, BoardEvent, BoardRun, BoardWrite } from "./board.js"
import type { FlowOptions, FlowSnapshot } from "./flows.js"
import type { Connection } from "./sqlite.js"

export type BoardHttpOperation = "apply" | "read" | "claim" | "finish" | "publish" | "receipt"

export interface BoardHttpOptions extends FlowOptions {
  readonly scope: string
  readonly source: string
  /** Resolve a live host identity synchronously. No field in a request grants access. */
  readonly authorize: (query: {
    readonly authorization: string
    readonly operation: BoardHttpOperation
    readonly item: string
  }) => BoardActor | undefined
  /** Optional local queue insertion. The callback runs inside the issuer's transaction. */
  readonly onClaim?: (run: BoardRun, flow: FlowSnapshot, actor: BoardActor) => boolean
  /** Optional local status projection. Return false to roll back publication and its receipt. */
  readonly onPublish?: (write: BoardWrite, actor: BoardActor) => boolean
}

export interface BoardHttpCard extends BoardCard {
  readonly publication?: Pick<BoardWrite, "run" | "revision" | "head" | "kind" | "through">
}

export type BoardHttpReceipt = { readonly kind: "accepted"; readonly write: BoardWrite }
export type BoardHttpResult = BoardHttpReceipt | {
  readonly kind: "unknown"
  readonly id: string
  readonly item: string
}

export interface BoardClientOptions {
  readonly endpoint: string
  readonly authorization: (query: { readonly operation: BoardHttpOperation; readonly item: string }) => string
  readonly timeoutMs?: number
}

export interface BoardClient {
  apply(event: BoardEvent): Promise<ReturnType<Board["apply"]>>
  read(item: string): Promise<BoardHttpCard>
  claim(item: string, key: string): Promise<BoardRun | null>
  finish(item: string, run: string): Promise<ReturnType<Board["finish"]>>
  publish(write: BoardWrite): Promise<BoardHttpResult>
  receipt(item: string, id: string): Promise<BoardHttpReceipt | null>
}

export declare function createBoardHandler(db: Connection, options: BoardHttpOptions): (request: Request) => Promise<Response>
export declare function openBoardClient(options: BoardClientOptions): BoardClient
