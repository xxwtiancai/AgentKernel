import type { Action } from "./coordination.js"
import type { Domain, DomainDecision, DomainEvent, Facts } from "./domain.js"
import type { TeamStorage } from "./agents.js"

export interface Connection {
  readonly isTransaction: boolean
  exec(sql: string): void
  prepare(sql: string): {
    get(...args: string[]): unknown
    run(...args: (string | number)[]): { changes: number | bigint }
  }
}
export interface DomainStore {
  read(): Domain
  apply(event: DomainEvent, facts: Facts, expectedRevision?: number): DomainDecision
  claim(actionId: string, facts: Facts): Action | undefined
  recover(facts: Facts): Domain
  history(facts: Facts): readonly { event: DomainEvent; namespace: string; instance: string }[]
  close(): void
}
export declare function transaction<T>(db: Pick<Connection, "exec" | "isTransaction">,
  write: () => T extends PromiseLike<unknown> ? never : T): T
export declare function openStore(source: string | Connection, scope: string): DomainStore
export declare function sqlite(path: string): TeamStorage
