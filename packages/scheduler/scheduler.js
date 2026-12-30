function positive(n) {
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new RangeError("capacity and weights must be positive integers");
  }
  return n;
}

function waitingLimit(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Invalid waiting limit");
  return value;
}

function refusal(code) {
  return Object.assign(new Error(code === "queue_full" ? "Waiting queue is full" : "Queue wait expired"), { code });
}

/** One shared scheduler per host. A task starts only after it owns capacity. */
export class Scheduler {
  #limit;
  #used = 0;
  #running = 0;
  #waiting = 0;
  #queues = new Map();
  #last;
  #deadlines = new Set();
  #active = new Map();
  #perSession;
  #maxWaiting;
  #maxWaitingPerSession;
  #waitTimeoutMs;

  constructor(limit = 2, { perSession = Number.MAX_SAFE_INTEGER, maxWaiting = Number.MAX_SAFE_INTEGER,
    maxWaitingPerSession = Number.MAX_SAFE_INTEGER, waitTimeoutMs } = {}) {
    this.#limit = positive(limit);
    this.#perSession = positive(perSession);
    this.#maxWaiting = waitingLimit(maxWaiting);
    this.#maxWaitingPerSession = waitingLimit(maxWaitingPerSession);
    if (waitTimeoutMs !== undefined && positive(waitTimeoutMs) > 2147483647) {
      throw new RangeError("Invalid wait timeout");
    }
    this.#waitTimeoutMs = waitTimeoutMs;
  }

  status() {
    return { limit: this.#limit, used: this.#used, running: this.#running, waiting: this.#waiting };
  }

  resize(limit) {
    positive(limit);
    this.#expire();
    for (const queue of this.#queues.values()) {
      for (const ticket of queue) {
        if (ticket.weight > limit) {
          // Expiring a reservation may have unblocked work under the still-current limit.
          this.#drain();
          throw new RangeError("limit would strand a waiting request");
        }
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

  #expire() {
    if (!this.#deadlines.size) return;
    // Every waiter has the same timeout, so insertion order is deadline order.
    const now = performance.now();
    for (const ticket of this.#deadlines) {
      if (ticket.deadline > now) break;
      ticket.remove(refusal("queue_timeout"));
    }
  }

  #drain() {
    this.#expire();
    while (this.#queues.size && this.#used < this.#limit) {
      let session, deferred;
      for (const key of this.#queues.keys()) {
        if ((this.#active.get(key) ?? 0) >= this.#perSession) continue;
        session = key;
        if (session !== this.#last) break;
        deferred = key;
      }
      if (session === undefined) return;
      if (deferred && deferred !== session) this.#rotate(deferred);
      const queue = this.#queues.get(session);
      const ticket = queue.values().next().value;
      if (ticket.signal?.aborted) {
        ticket.remove(ticket.signal.reason);
        continue;
      }
      if (ticket.deadline !== undefined && performance.now() >= ticket.deadline) {
        ticket.remove(refusal("queue_timeout"));
        continue;
      }
      // Reserve the next turn for heavy work instead of starving it.
      if (this.#used + ticket.weight > this.#limit) return;
      queue.delete(ticket);
      this.#rotate(session);
      this.#last = session;
      this.#waiting--;
      this.#running++;
      this.#active.set(session, (this.#active.get(session) ?? 0) + 1);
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
      let timer;
      const detach = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          this.#deadlines.delete(ticket);
        }
        signal?.removeEventListener("abort", cancel);
      };
      const ticket = {
        weight, signal,
        deadline: undefined,
        grant() { detach(); resolve(); },
        remove: reason => {
          if (!queue.delete(ticket)) return;
          detach();
          if (!queue.size) this.#queues.delete(session);
          this.#waiting--;
          reject(reason);
        },
      };
      const cancel = () => {
        ticket.remove(signal.reason);
        this.#drain();
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.#queues.set(session, queue);
      queue.add(ticket);
      this.#waiting++;
      // Count only tickets left waiting after a synchronous admission attempt.
      this.#drain();
      if (!queue.has(ticket)) return;
      if (this.#waiting > this.#maxWaiting || queue.size > this.#maxWaitingPerSession) {
        ticket.remove(refusal("queue_full"));
        return;
      }
      if (this.#waitTimeoutMs !== undefined) {
        ticket.deadline = performance.now() + this.#waitTimeoutMs;
        this.#deadlines.add(ticket);
        const expire = () => {
          const remaining = ticket.deadline - performance.now();
          if (remaining > 0) {
            timer = setTimeout(expire, Math.ceil(remaining));
            return;
          }
          ticket.remove(refusal("queue_timeout"));
          this.#drain();
        };
        timer = setTimeout(expire, this.#waitTimeoutMs);
      }
    });
    try {
      // Also handle cancellation between granting and resuming.
      signal?.throwIfAborted();
      return await operation(signal);
    } finally {
      this.#used -= weight;
      this.#running--;
      const remaining = this.#active.get(session) - 1;
      if (remaining) this.#active.set(session, remaining);
      else this.#active.delete(session);
      if (!this.#running && !this.#waiting) this.#last = undefined;
      this.#drain();
    }
  }
}
