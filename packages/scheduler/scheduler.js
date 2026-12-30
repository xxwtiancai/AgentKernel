function positive(n) {
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new RangeError("capacity and weights must be positive integers");
  }
  return n;
}

/** One shared scheduler per host. A task starts only after it owns capacity. */
export class Scheduler {
  #limit;
  #used = 0;
  #running = 0;
  #waiting = 0;
  #queues = new Map();
  #last;

  constructor(limit = 2) {
    this.#limit = positive(limit);
  }

  status() {
    return { limit: this.#limit, used: this.#used, running: this.#running, waiting: this.#waiting };
  }

  resize(limit) {
    positive(limit);
    for (const queue of this.#queues.values()) {
      for (const ticket of queue) {
        if (ticket.weight > limit) throw new RangeError("limit would strand a waiting request");
      }
    }
    this.#limit = limit;
    this.#drain();
  }

  #rotate(session) {
    const queue = this.#queues.get(session);
    this.#queues.delete(session);
    if (queue.size) this.#queues.set(session, queue);
  }

  #drain() {
    while (this.#queues.size && this.#used < this.#limit) {
      let session = this.#queues.keys().next().value;
      if (this.#queues.size > 1 && session === this.#last) {
        this.#rotate(session);
        session = this.#queues.keys().next().value;
      }
      const queue = this.#queues.get(session);
      const ticket = queue.values().next().value;
      // Reserve the next turn for heavy work instead of starving it.
      if (this.#used + ticket.weight > this.#limit) return;
      queue.delete(ticket);
      this.#rotate(session);
      this.#last = session;
      this.#waiting--;
      this.#running++;
      this.#used += ticket.weight;
      ticket.grant();
    }
  }

  async run(session, operation, { weight = 1, signal } = {}) {
    if (typeof session !== "string" || !session.trim()) throw new TypeError("invalid session");
    if (typeof operation !== "function") throw new TypeError("supply a function, not a promise");
    if (positive(weight) > this.#limit) throw new RangeError("weight exceeds limit");
    signal?.throwIfAborted();
    await new Promise((resolve, reject) => {
      const queue = this.#queues.get(session) ?? new Set();
      const ticket = {
        weight,
        grant() {
          signal?.removeEventListener("abort", cancel);
          resolve();
        },
      };
      const cancel = () => {
        if (!queue.delete(ticket)) return;
        if (!queue.size) this.#queues.delete(session);
        this.#waiting--;
        reject(signal.reason);
        this.#drain();
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.#queues.set(session, queue);
      queue.add(ticket);
      this.#waiting++;
      this.#drain();
    });
    try {
      // Also handle cancellation between granting and resuming.
      signal?.throwIfAborted();
      return await operation(signal);
    } finally {
      this.#used -= weight;
      this.#running--;
      if (!this.#running && !this.#waiting) this.#last = undefined;
      this.#drain();
    }
  }
}
