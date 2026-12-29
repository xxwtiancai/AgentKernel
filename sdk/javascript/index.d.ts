export interface Status {
  limit: number;
  used: number;
  running: number;
  waiting: number;
}

export interface RunOptions {
  weight?: number;
  signal?: AbortSignal;
}

export declare class Scheduler {
  constructor(limit?: number);
  status(): Status;
  resize(limit: number): void;
  run<T>(session: string, operation: (signal?: AbortSignal) => T | PromiseLike<T>,
         options?: RunOptions): Promise<T>;
}
