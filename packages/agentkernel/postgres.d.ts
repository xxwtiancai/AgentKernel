import type { DomainStore } from "./sqlite.js"

export interface PostgresClient {
  query(sql: string, params?: (string | number)[]): Promise<{
    rows: Record<string, unknown>[]
  }>
}

export interface PostgresOptions {
  readonly pool?: { readonly id: string; readonly capacity: number }
}

export type PostgresStore = {
  [Method in keyof DomainStore]: (...args: Parameters<DomainStore[Method]>) => Promise<ReturnType<DomainStore[Method]>>
}

/** Reserve a dedicated, idle client until store.close(). The host owns the connection. */
export declare function openPostgres(client: PostgresClient, scope: string,
  options?: PostgresOptions): Promise<PostgresStore>
