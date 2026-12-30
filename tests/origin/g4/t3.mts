// T3 Tools Inc., d162d2b47b5fcc405cb5aea78ade8af5dca27faf. MIT in T3-LICENSE.txt.
type ServerProviderUsageWindow = { id: string; modelIds?: readonly string[] };
type ThreadId = string;
type Job = {
  id: string; parent: ThreadId; arrival: number; parentTurn: number;
  model?: string; checkout?: string; grantOrder?: number;
};
type Account = {
  pending: Job[];
  modelResets: Map<string, { model: string | ServerProviderUsageWindow }>;
};
type PlaceRow = {
  seq: number; pool: string; run_id: string; name: string; state: "queued" | "returning";
};

const SCOPED_WINDOW_PREFIX = "seven_day_";
const scopeToken = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_");

export function claudeScopedWindowId(displayName: string): string {
  return `${SCOPED_WINDOW_PREFIX}${scopeToken(displayName)}`;
}

/** A model-scoped weekly allowance blocks only its own model; an unknown model is not blocked. */
export function windowLimitsModel(
  window: Pick<ServerProviderUsageWindow, "id">,
  model: string | null,
): boolean {
  if (!window.id.startsWith(SCOPED_WINDOW_PREFIX)) return true;
  return model !== null && scopeToken(model).includes(window.id.slice(SCOPED_WINDOW_PREFIX.length));
}

function modelBlocked({ modelResets }: Account, model: string | undefined) {
  return (
    model &&
    modelResets.size &&
    (modelResets.has(model) ||
      modelResets
        .values()
        .some(
          ({ model: window }) =>
            typeof window === "object" &&
            (window.modelIds?.includes(model) ?? windowLimitsModel(window, model)),
        ))
  );
}

function nextJob(account: Account, waiting: ReadonlySet<string>) {
  // Siblings can inherit different rotation positions when two login queues merge.
  const heads = new Map<ThreadId, Job>();
  let retry: Job | undefined;
  for (const job of account.pending) {
    if (job.checkout && waiting.has(job.checkout)) continue;
    if (modelBlocked(account, job.model)) continue;
    if (job.grantOrder !== undefined) {
      if (job.grantOrder < (retry?.grantOrder ?? Infinity)) retry = job;
      continue;
    }
    const first = heads.get(job.parent);
    if (!first || job.arrival < first.arrival) heads.set(job.parent, job);
  }
  if (retry) return retry;
  let selected: Job | undefined;
  for (const job of heads.values()) {
    if (!selected || job.parentTurn < selected.parentTurn) selected = job;
  }
  return selected;
}

export { nextJob };

export function give(places: Array<Omit<PlaceRow, "state"> & {
  state: PlaceRow["state"] | "held" | "back"; size: number; paused: number;
}>) {
    /** Per pool, how many places are held and the smallest limit among them. */
    const inside = new Map<string, { n: number; limit: number }>();
    const room = (pool: string, n: number, limit: number) => {
      const now = inside.get(pool);
      return (now?.n ?? 0) + n <= Math.min(now?.limit ?? Infinity, limit);
    };
    const enter = (pool: string, n: number, limit: number) => {
      const now = inside.get(pool);
      inside.set(pool, { n: (now?.n ?? 0) + n, limit: Math.min(now?.limit ?? Infinity, limit) });
    };
    /** The places each resumed run waits to take back, runs in the order they first asked. */
    const returning = new Map<string, Array<(typeof places)[number]>>();
    for (const place of places) {
      if (place.state === "held" || place.state === "back") {
        enter(place.pool, 1, Number(place.size));
      }
      if (place.state !== "returning" || Number(place.paused) === 1) continue;
      returning.set(place.run_id, [...(returning.get(place.run_id) ?? []), place]);
    }
    const given: Array<PlaceRow> = [];
    const take = (place: (typeof places)[number], state: PlaceRow["state"]) =>
      given.push({
        seq: place.seq,
        pool: place.pool,
        run_id: place.run_id,
        name: place.name,
        state,
      });
    /** Pools without room for a resumed run or a queued request, which let nobody behind in. */
    const closed = new Set<string>();
    for (const [runId, back] of returning) {
      const wants = new Map<string, { n: number; limit: number }>();
      for (const place of back) {
        const want = wants.get(place.pool);
        wants.set(place.pool, {
          n: (want?.n ?? 0) + 1,
          limit: Math.min(want?.limit ?? Infinity, Number(place.size)),
        });
      }
      const short = [...wants].filter(([pool, want]) => !room(pool, want.n, want.limit));
      if (short.length === 0 && [...wants.keys()].every((pool) => !closed.has(pool))) {
        for (const [pool, want] of wants) enter(pool, want.n, want.limit);
        for (const place of back) take(place, "returning");
        returning.delete(runId);
        continue;
      }
      for (const [pool] of short) closed.add(pool);
    }
    for (const place of places) {
      if (place.state !== "queued" || Number(place.paused) === 1) continue;
      // Its run waits to come back, and would hold this place without going on.
      if (returning.has(place.run_id) || closed.has(place.pool)) continue;
      if (!room(place.pool, 1, Number(place.size))) {
        closed.add(place.pool);
        continue;
      }
      enter(place.pool, 1, Number(place.size));
      take(place, "queued");
    }
    return given;
}
