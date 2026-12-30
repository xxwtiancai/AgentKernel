export interface AcpTransport {
  readonly stdout: AsyncIterable<Uint8Array>
  readonly stdin: {
    write(data: string): boolean
    on(event: "error", listener: (error: Error) => void): unknown
    end(): unknown
  }
}

export type AcpMessage = Readonly<Record<string, unknown>>
export interface AcpPermission {
  readonly requestId: number | string
  readonly sessionId: string
  readonly toolCall: AcpMessage & { readonly toolCallId: string }
  readonly options: readonly (AcpMessage & { readonly optionId: string })[]
}

export interface AcpOptions {
  readonly roots?: readonly string[]
  readonly subagents?: boolean
  readonly onUpdate?: (event: {
    readonly sessionId: string
    readonly update: AcpMessage & { readonly sessionUpdate: string }
    readonly historical: boolean
  }) => void
  readonly onPermission?: (request: AcpPermission, signal: AbortSignal) =>
    string | null | PromiseLike<string | null>
}

export interface AcpSession {
  readonly sessionId: string
  readonly parent: string | null
  readonly root: string
  readonly active: boolean
  readonly canCancel: boolean
  readonly state: (AcpMessage & { readonly state: string }) | null
}

export interface AcpClient {
  readonly protocolVersion: 1
  readonly capabilities: AcpMessage
  readonly closed: Promise<Error | undefined>
  sessions(): AcpSession[]
  newSession(cwd: string): Promise<string>
  load(sessionId: string, cwd: string): Promise<void>
  resume(sessionId: string, cwd: string): Promise<void>
  prompt(sessionId: string, text: string): Promise<AcpMessage & { readonly stopReason: string }>
  cancel(sessionId: string): void
  closeSession(sessionId: string): Promise<void>
  disconnect(): void
}

export declare function connectAcp(transport: AcpTransport, options?: AcpOptions): Promise<AcpClient>
