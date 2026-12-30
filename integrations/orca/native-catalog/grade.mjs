import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const [mode, folder] = process.argv.slice(2);
const read = name => readFileSync(folder + "/" + name, "utf8");
const baseline = read("orca.md");
function table(header) {
  const lines = baseline.slice(baseline.indexOf("| " + header + " |")).split("\n\n")[0].split("\n");
  assert.ok(lines[0].startsWith("| " + header + " |"));
  return lines.slice(2).map(line => line.split("|").slice(1, -1).map(value => value.trim()));
}

const cli = read("orca-cli.tsv").trimEnd().split("\n").slice(1).map(line => {
  const [name, flags, count] = line.split("\t");
  const values = flags.split(",");
  assert.equal(values.length, Number(count));
  return { name, flags: values };
});
const projection = cli.map(row => row.name + " " + row.flags.join(",") + "\n").join("");
assert.equal(createHash("sha256").update(projection).digest("hex"),
  "7a90bb550dca422bebf43da374cf162797ef728bb13b27f4fde01a6ecb7e6e1d");

const names = table("CLI 子命令").flatMap(([, rpc]) => rpc.split("、")).sort();
assert.equal(names.length, 66);
assert.equal(new Set(names).size, names.length);
const classes = new Map();
for (const [group, phone, peer, methods] of table("CALLERS 后缀")) {
  if (group === "0") continue;
  for (const method of methods.split("，")[0].split("、")) {
    assert.ok(names.includes(method) && !classes.has(method));
    classes.set(method, {
      phone: phone === "执行主机",
      reach: peer.startsWith("拒绝") ? "refused" : peer.split("，")[0],
      member: peer.includes("含 member"), view: methods.includes("own-fact") ? "own-fact" : "device"
    });
  }
}
assert.equal(classes.size, 23);
const rpc = Object.fromEntries(names.map(name => {
  const { phone, reach, member, view } = classes.get(name) ??
    { phone: false, reach: "refused", member: false, view: "device" };
  return [name, {
    phone, route: phone ? "execution-host" : null, reach, view,
    teammate: reach !== "refused", member, paused: false, retired: ["run", "runStop"].includes(name)
  }];
}));
const capabilities = table("案例").flatMap(([, list]) => list.split("、").map(id => {
  const value = id.slice(1, -1);
  return "orchestration." + (value.endsWith(".v2") ? value : value + ".v1");
})).sort();
assert.equal(capabilities.length, 32);
const expected = {
  schema: 1, cli, hidden: ["approve", "worker-retain"],
  rpc, capabilities,
  mutations: { check: true, peek: false, acknowledgePeek: true, all: false, unreadFalse: false,
    dispatch: true, dryRun: false }
};

function verify(observed) {
  assert.deepEqual(observed, expected);
  const count = property => Object.values(observed.rpc).filter(row => row[property]).length;
  return { commands: observed.cli.length, flags: observed.cli.reduce((n, row) => n + row.flags.length, 0),
    hidden: observed.hidden.length, methods: Object.keys(observed.rpc).length, mobile: count("phone"),
    teammate: count("teammate"), member: count("member"), paused: count("paused"),
    retired: count("retired"), hostDeclarations: observed.capabilities.length };
}
if (mode === "controls") {
  verify(structuredClone(expected));
  const controls = {
    orderedFlags: row => row.cli[0].flags.reverse(),
    leakedCommand: row => row.cli.push({ name: "approve", flags: [] }),
    missingAlias: row => row.hidden.pop(),
    missingMethod: row => delete row.rpc.gateList,
    swappedScope: row => {
      row.rpc.workerDockRead.member = false;
      row.rpc.workerDockStop.member = true;
    },
    routeDrift: row => { row.rpc.workerTerminalUserInput.route = "paired-desktop"; },
    phoneWrite: row => { row.rpc.workerDockStop.phone = true; },
    pausedMember: row => { row.rpc.peerMailPull.paused = true; },
    lostRetirement: row => { row.rpc.run.retired = false; },
    clientAsHost: row => { row.capabilities[0] = "orchestration.person-approvals.v1"; },
    consumptivePeek: row => { row.mutations.peek = true; },
    dryRunWrite: row => { row.mutations.dryRun = true; }
  };
  for (const change of Object.values(controls)) {
    const altered = structuredClone(expected);
    change(altered);
    assert.throws(() => verify(altered), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: Object.keys(controls) }));
} else {
  assert.equal(mode, "verify");
  const observed = JSON.parse(read("observed.json"));
  const params = [...read("rpc-params-catalog.generated.ts").matchAll(/^  'orchestration\.([^']+)'[:,]?/gm)]
    .map(match => match[1]).sort();
  assert.deepEqual(params, Object.keys(observed.rpc).sort());
  console.log(JSON.stringify(verify(observed)));
}
