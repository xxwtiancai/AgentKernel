export interface ServiceRef {
  readonly key: string
  readonly instance: string
}

export interface ServiceStatus extends ServiceRef {
  readonly owners: readonly string[]
  readonly ownership: "borrowed" | "temporary" | "shared" | "retained"
  readonly containment: "node" | "unverified" | "external"
  readonly pid: number | null
  readonly port: number | null
  readonly phase: "starting" | "ready" | "unreachable" | "stopping" | "stopped" | "detached" | "unknown"
  readonly exit: { readonly code: number | null; readonly signal: string | null } | null
  readonly cleanup: "active" | "preserved" | "released" | "unknown"
  readonly risk: "startup" | "process" | "receipt" | "endpoint" | "tree" | null
}

export interface Services {
  start(owner: string, spec: { key: string; module: string; args?: readonly string[] }): Promise<ServiceStatus>
  borrow(owner: string, spec: ServiceRef & { port: number }): Promise<ServiceStatus>
  inspect(key: string): ServiceStatus
  probe(owner: string, ref: ServiceRef): Promise<ServiceStatus>
  share(owner: string, ref: ServiceRef, recipient: string): ServiceStatus
  retain(owner: string, ref: ServiceRef, recipient: string): ServiceStatus
  release(owner: string, ref: ServiceRef): Promise<ServiceStatus>
  closeOwner(owner: string): Promise<ServiceStatus[]>
}

export declare function createServices(options?: { timeoutMs?: number; graceMs?: number; restrictChildren?: boolean }): Services
export declare function serviceReady(port: number, shutdown: () => void | Promise<void>): void
