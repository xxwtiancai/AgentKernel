import type { DomainEvent } from "./domain.js"

export declare function canonical(value: unknown): string
export declare function decodeEvent(value: unknown): DomainEvent
