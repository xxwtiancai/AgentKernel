import assert from "node:assert/strict";

const inactive = "dispatch_inactive";
const changed = "worker_identity_changed";

function observation(label, admission, outcome, state, writes = 0, history = 0) {
  return { label, admission, outcome, preview: outcome, previewWrites: 0, writes, history, ...state };
}
const start = { owner: "lead", status: ["active", "active", "blocked"], results: [], transitions: 0, grants: 2 };
const second = { ...start, status: ["active", "succeeded", "blocked"], results: ["B>lead:bravo"], transitions: 1 };
const common = [
  observation("replacement", changed, "rejected", start),
  observation("wrong-call", null, "rejected", start),
  observation("wrong-artifact", null, "rejected", start),
  observation("wrong-grant", null, "rejected", start),
  observation("wrong-epoch", null, "rejected", start),
  observation("second", null, "applied", second, 1),
  observation("second-again", null, "duplicate", second),
];
const handed = { ...second, owner: "next", transitions: 2 };
const moved = observation("handoff", "outside-scope", "applied", handed, 1);
const first = {
  ...second, status: ["succeeded", "succeeded", "ready"],
  results: [...second.results, "A>lead:alpha"], transitions: 2,
};
const both = { ...first, owner: "next", results: [...second.results, "A>next:alpha"], transitions: 3 };
const stopping = { ...handed, status: ["stopping", "succeeded", "blocked"], transitions: 3 };

export const expected = {
  handoffFirst: [...common, moved,
    observation("first", null, "applied", both, 1),
    observation("first-again", null, "duplicate", both)],
  reportFirst: [...common,
    observation("first", null, "applied", first, 1),
    observation("handoff", "outside-scope", "stale", first),
    observation("first-again", null, "duplicate", first)],
  stopped: [...common, moved,
    observation("stop", "outside-scope", "applied", stopping, 1),
    observation("first", inactive, "stale", stopping, 1, 1),
    observation("first-again", inactive, "stale", stopping, 0, 1)],
};

export function judge(rows) {
  assert.deepStrictEqual(rows, expected);
}
