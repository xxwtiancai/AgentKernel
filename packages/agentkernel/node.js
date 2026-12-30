import { AsyncLocalStorage } from "node:async_hooks";
import { Scheduler as Queue } from "../scheduler/scheduler.js";

// The browser entry has no dependency on Node. Node also guards nested calls
// that would otherwise wait for the slot held by their own parent.
export class Scheduler extends Queue {
  #scope = new AsyncLocalStorage();

  async run(session, operation, options) {
    if (this.#scope.getStore()?.active) throw new Error("nested calls to the same Scheduler risk deadlock");
    if (typeof operation !== "function") throw new TypeError("supply a function, not a promise");
    return super.run(session, signal => {
      const lease = { active: true };
      return this.#scope.run(lease, async () => {
        try {
          return await operation(signal);
        } finally {
          lease.active = false;
        }
      });
    }, options);
  }
}
