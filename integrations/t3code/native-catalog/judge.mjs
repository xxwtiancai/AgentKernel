import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const [, , table, directory] = process.argv;
const revision = "d162d2b47b5fcc405cb5aea78ade8af5dca27faf";
const protocol = "2026-07-28";
const rows = readFileSync(table, "utf8").trimEnd().split("\n").slice(1).map(line => {
  const [name, , condition, , ...columns] = line.split("\t");
  assert.match(name, /^[a-z][a-z0-9_]+$/u);
  const bits = columns.slice(0, 7);
  assert.match(bits.join(""), /^[01]{7}$/u);
  return { name, condition, bits };
});
const frozen = rows.map(row => row.name).sort();
assert.equal(frozen.length, 105);
assert.equal(new Set(frozen).size, frozen.length);

const names = (column, ...removed) => rows
  .filter(row => row.bits[column] === "1" && !removed.includes(row.condition))
  .map(row => row.name).sort();
const roles = ["parent", "child", "outside", "linked"];
const profiles = Object.fromEntries([...roles, "deferred", "proxy", "direct"].map((role, i) => [role, names(i)]));
assert.deepEqual(Object.values(profiles).map(list => list.length), [100, 98, 72, 73, 4, 6, 2]);
const full = {
  ...profiles,
  outsideWrite: profiles.outside,
  linkedRead: profiles.linked,
  noBackground: names(0, "hiddenWithoutBackgroundWait"),
  noLinks: names(0, "hiddenWhileLinksOff"),
  noForge: names(0, "hiddenWithoutForge"),
  unknownForge: profiles.parent,
  noGroups: names(0, "hiddenWhileThreadGroupsOff"),
  noFeedback: names(0, "hiddenWhileFeedbackOff"),
};
const defaults = {};
for (const [i, role] of roles.entries()) {
  defaults[role] = names(i, "homeWidgets", "hiddenWhileThreadGroupsOff");
  defaults[role + "NoFeedback"] = defaults[role].filter(name => name !== "t3_feedback");
}
assert.deepEqual(roles.map(key => defaults[key].length), [96, 94, 68, 69]);

function differences(observed, wanted) {
  const mismatch = [];
  for (const key of new Set([...Object.keys(observed), ...Object.keys(wanted)])) {
    const actual = observed[key], expected = wanted[key];
    if (!Array.isArray(actual) || !Array.isArray(expected)) {
      mismatch.push({ key, cause: expected ? "missing-profile" : "unexpected-profile" });
      continue;
    }
    const removed = expected.filter(name => !actual.includes(name));
    const changed = {
      "missing-registration": removed.filter(name => name.startsWith("t3_widget_")),
      "missing-tool": removed.filter(name => !name.startsWith("t3_widget_")),
      "unexpected-tool": actual.filter(name => !expected.includes(name)),
      "duplicate-tool": actual.filter((name, i) => actual.indexOf(name) !== i),
    };
    for (const [cause, names] of Object.entries(changed)) {
      if (names.length) mismatch.push({ key, cause, names });
    }
  }
  return mismatch;
}

function compare(observed, wanted) {
  assert.deepEqual(differences(observed, wanted), []);
}

function aliasDifferences(observed) {
  const mismatch = [];
  for (const name of new Set([...frozen, ...Object.keys(observed)])) {
    const presentation = name === "tool_call" ? null : name;
    const expected = frozen.includes(name) ? { bare: presentation, mcp: presentation,
      direct: presentation, opencode: presentation, foreign: null } : undefined;
    if (!isDeepStrictEqual(observed[name], expected)) {
      mismatch.push({ name, cause: "presentation-alias", expected, actual: observed[name] });
    }
  }
  return mismatch;
}

function aliases(observed) {
  assert.deepEqual(aliasDifferences(observed), []);
}

if (!directory) {
  const valid = Object.fromEntries(frozen.map(name => {
    const value = name === "tool_call" ? null : name;
    return [name, { bare: value, mcp: value, direct: value, opencode: value, foreign: null }];
  }));
  aliases(valid);
  compare(full, full);
  const withoutWidgets = full.parent.filter(name => !name.startsWith("t3_widget_"));
  const damages = differences({ ...full, parent: withoutWidgets, proxy: full.deferred }, full);
  assert.deepEqual(damages.map(({ key, cause }) => [key, cause]),
    [["parent", "missing-registration"], ["proxy", "missing-tool"]]);
  const controls = {
    "missing-home-widgets": () => compare({ ...full, parent: withoutWidgets }, full),
    "outside-delegation": () => compare({ ...full, outside: [...full.outside, "delegate_task"] }, full),
    "child-as-parent": () => compare({ ...full, child: full.parent }, full),
    "duplicate-name": () => compare({ ...full, parent: [...full.parent, full.parent[0]] }, full),
    "deferred-as-proxy": () => compare({ ...full, deferred: full.proxy }, full),
    "direct-substitution": () => compare({ ...full, direct: ["delegate_task", "task_status"] }, full),
    "forge-unknown-as-absent": () => compare({ ...full, noForge: full.unknownForge }, full),
    "optional-registrations": () => compare({ ...defaults, parent: full.parent }, defaults),
    "lost-link": () => compare({ ...full, linked: full.outside }, full),
    "unknown-alias": () => aliases({ ...valid, tool_call: valid.tool_search }),
    "foreign-alias": () => aliases({ ...valid, delegate_task: { ...valid.delegate_task, foreign: "delegate_task" } }),
  };
  for (const [key, control] of Object.entries(controls)) assert.throws(control, assert.AssertionError, key);
  console.log(JSON.stringify({ revision, protocol, rejected: Object.keys(controls), frozen: frozen.length }));
} else {
  const verdict = { revision, protocol, evidence: "in-process listing with supplied caller profiles" };
  const mismatches = [];
  for (const [mode, expected] of Object.entries({ full, defaults })) {
    const actual = JSON.parse(readFileSync(join(directory, mode + ".json"), "utf8"));
    assert.equal(actual.revision, revision);
    assert.equal(actual.protocol, protocol);
    assert.equal(actual.mode, mode);
    const diff = differences(actual.profiles, expected);
    if (actual.widgets?.registration !== (mode === "full") || actual.widgets?.requested !== (mode === "full")) {
      diff.push({ key: "homeWidgets", cause: "feature-flag", actual: actual.widgets });
    }
    if (diff.length) mismatches.push({ mode, widgets: actual.widgets, differences: diff });
    verdict[mode] = Object.fromEntries(Object.entries(actual.profiles).map(([key, list]) => [key, list.length]));
    if (mode === "full") {
      const observedNames = new Set(Object.values(actual.profiles).flat());
      const union = differences({ union: [...observedNames] }, { union: frozen });
      if (union.length) mismatches.push({ mode, differences: union });
      mismatches.push(...aliasDifferences(actual.aliases));
      verdict.union = observedNames.size;
      const labels = [...actual.displayNames].sort();
      const visible = labels.filter(name => observedNames.has(name));
      const expectedLabels = frozen.filter(name => name !== "tool_call");
      if (!isDeepStrictEqual(visible, expectedLabels)) {
        mismatches.push(...differences({ display: visible }, { display: expectedLabels }));
      }
      verdict.displayOnly = labels.filter(name => !observedNames.has(name));
    }
  }
  writeFileSync(join(directory, "differences.json"), JSON.stringify(mismatches, null, 2) + "\n");
  assert.deepEqual(mismatches, []);
  writeFileSync(join(directory, "verdict.json"), JSON.stringify(verdict, null, 2) + "\n");
  console.log(JSON.stringify(verdict));
}
