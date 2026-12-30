type Mode = "native" | "shadow" | "managed"

export declare function switchCompletion(queue: object, thread: string, expected: number, mode: Mode): number

export declare function decideCompletion<
  Projection,
  Completion extends { messageId: string },
  Delivery,
>(
  queue: object,
  thread: string,
  projection: Projection,
  completion: Completion,
  native: (projection: Projection, completion: Completion) => Delivery | undefined,
  undelivered: (projection: Projection, messageId: Completion["messageId"]) => boolean,
): {
  readonly mode: Mode
  readonly epoch: number
  readonly delivery: Delivery | undefined
  readonly agrees?: boolean
  readonly current: () => boolean
}
