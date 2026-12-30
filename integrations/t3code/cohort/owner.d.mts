import type { DatabaseSync } from "node:sqlite";
import type { Mode, Stamp } from "./adapter.mjs";

export declare const schema: string
export declare function install(db: DatabaseSync): void
export declare function attachController(runtime: object, db: DatabaseSync, thread: string,
  role?: Stamp["role"], expected?: Stamp): void
export declare function transfer(db: DatabaseSync, prior: Stamp, mode: Mode): Stamp
export { checkClaim, currentClaim, switchCohort } from "./adapter.mjs"
