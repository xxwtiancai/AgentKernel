export type LineRequest =
  | readonly [2, "hello"]
  | readonly [2, "submit", request: string, task: string, input: string]
  | readonly [2, "read", request: string, task: string]
  | readonly [2, "claim", request: string, task: string, action: string]
  | readonly [2, "ask", request: string, task: string, attempt: string, grant: string, question: string, body: string]
  | readonly [2, "reply", request: string, task: string, question: string, body: string]
  | readonly [2, "commit" | "fail", request: string, task: string, attempt: string, grant: string, result: string]

export interface LineProcess {
  readonly argv: readonly string[]
  readonly stdin: AsyncIterable<Uint8Array>
  readonly stdout: {
    write(text: string, callback: (error?: Error | null) => void): boolean
  }
}

export declare function runLines(io: LineProcess): Promise<void>
