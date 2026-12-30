import type { Domain } from "../agentkernel/domain.js"
import type { WaitingItem } from "../agentkernel/coordination.js"

export type Submission = { payload: string; task: string; retries: number }
export interface Checkpoint {
  seq: number
  members: string
  names: [string, [string, WaitingItem][]][]
  remaining: [string, number][]
  submissions: [string, Submission][]
}
export interface Journal {
  load(): { domain: Domain; local?: Checkpoint }
  save(domain: Domain, local: Checkpoint, expectedRevision: number): void
  close(): void
}
export interface Storage {
  open(scope: string): Journal
}
