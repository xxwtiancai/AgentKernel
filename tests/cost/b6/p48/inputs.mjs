const jobs = lane => Array.from({ length: 100 }, (_, i) => lane + (i + 1));

export const scenarios = [
  { name: "round-robin", slots: 1, perLane: 1, pending: 200,
    held: ["H1"], arrivals: [...jobs("A"), ...jobs("B")] },
  { name: "full-idle", slots: 2, perLane: 1, pending: 1,
    held: ["A1"], arrivals: ["A2", "A3", "B1"] },
  { name: "zero-wait", slots: 2, perLane: 1, pending: 0,
    held: ["A1"], arrivals: ["A2", "B1", "C1"] },
  { name: "global-full", slots: 2, perLane: 1, pending: 2,
    held: ["A1", "B1"], arrivals: ["A2", "C1", "D1"] },
  { name: "tenant-backlog", slots: 1, perLane: 1, pending: 2,
    held: ["A1"], arrivals: ["A2", "A3", "B1"] },
  { name: "expire", slots: 1, perLane: 1, pending: 1, timeoutMs: 150,
    held: ["A1"], arrivals: ["B1"], waitFor: "B1", afterWait: "C1" },
  { name: "callback", slots: 1, perLane: 1, pending: 3,
    held: ["H1"], arrivals: ["A1", "A2", "B1"], fault: "A1" },
];
