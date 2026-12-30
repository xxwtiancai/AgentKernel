import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { openStore, transaction } from "agentkernel-scheduler/sqlite";
import type { DomainEvent, Facts } from "agentkernel-scheduler/v2";

const key = z.string().min(1).max(128);
const scopeKey = { key, task: z.string().length(64) };
const control = defineRpc({
  name: "schedule.control",
  permissions: "automation.manage",
  input: z.discriminatedUnion("op", [
    z.object({ op: z.literal("submit"), key, scheduleId: key }).strict(),
    z.object({ op: z.literal("inspect"), ...scopeKey }).strict(),
    z.object({ op: z.literal("execute"), ...scopeKey }).strict(),
    z.object({ op: z.literal("stop"), ...scopeKey }).strict(),
  ]),
  output: z.object({
    task: z.string(), owner: z.string(), status: z.string(), decision: z.string(), revision: z.number(),
  }),
});
const watch = defineSubscription({
  name: "schedule.watch",
  permissions: "automation.manage",
  input: z.object(scopeKey).strict(),
  event: control.output,
});

function verify(ctx: PluginHandlerContext) {
  if (!ctx.origin.sessionId || ctx.account.service ||
      !ctx.account.permissions.includes("automation.manage") ||
      !ctx.account.permissions.includes("workspace.read")) {
    throw new Error("A live schedule operator with workspace access is required");
  }
  return ctx.account.id;
}

export default async function contribute(server: PluginServerContext) {
  let issued: string | undefined;
  const settings = server.registerSettings(defineSettings({
    id: "installation", scope: "host", version: 1,
    schema: z.object({
      id: z.string().uuid().default(() => issued ?? randomUUID()).refine(id => !issued || id === issued),
    }).strict(),
  }));
  const initial = await settings.read();
  if (initial.status !== "ready") throw new Error("Invalid installation settings");
  const installation = initial.values.id;
  issued = installation;

  async function requireActivation() {
    const current = await settings.read();
    if (current.status !== "ready" || current.revision === "missing" || current.values.id !== installation) {
      throw new Error("Inactive installation");
    }
  }

  const path = join(server.dataDir, "delegations.sqlite");
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
  const inFlight = new Set<string>();

  async function operate(input: z.infer<typeof control.input>, ctx: PluginHandlerContext) {
    const owner = verify(ctx);
    await requireActivation();
    const task = createHash("sha256")
      .update(JSON.stringify([server.host.id, installation, owner, input.key])).digest("hex");
    if (input.op !== "submit" && input.task !== task) throw new Error("Unrecognized operation");
    const target = "schedule.pause";
    const host = "@host";
    const facts = (actor: string): Facts => ({
      mode: "L2", namespace: "schedule.control", generation: 1, principal: actor,
      instance: actor === owner ? owner : installation, authorized: true,
      policy: "schedule-1", capacity: 1, nowMs: Date.now(),
      targets: { [target]: { state: "idle", instance: installation,
        caps: { routes: [], cancel: false, lookup: false, dedup: false } } },
    });
    const store = openStore(db, task);
    const read = () => store.read().graph.tasks[0];
    const apply = (id: string, actor: string, fact: DomainEvent["fact"]) =>
      store.apply({ schema: 2, scope: task, id, actor, fact }, facts(actor));
    const snapshot = (decision: string) => {
      const { revision, tasks } = store.read().graph;
      const row = tasks[0];
      if (!row || row.id !== task || row.owner !== owner) throw new Error("Missing delegation");
      return { task, owner, status: row.status, revision, decision };
    };
    try {
      const scheduleId = input.op === "submit" ? input.scheduleId : read()?.input;
      if (!scheduleId) throw new Error("Missing delegation");
      const schedule = await ctx.paseo.schedules.inspect(scheduleId);
      if (schedule.id !== scheduleId) throw new Error("Wrong schedule");
      await requireActivation();
      if (input.op === "submit") {
        const result = apply("register", owner, {
          kind: "submit", to: target, input: scheduleId, lane: task, task, after: [],
        });
        return snapshot(result.outcome);
      }
      if (input.op === "inspect") return snapshot("observed");
      if (inFlight.has(task)) return snapshot("inflight");
      store.recover(facts(host));
      const current = read();
      if (input.op === "stop") {
        if (current.status !== "ready") return snapshot("unchanged");
        return snapshot(apply("stop", owner, { kind: "stop", task, epoch: current.epoch }).outcome);
      }
      if (current.status === "ready") apply("dispatch", host, { kind: "tick" });
      const action = store.read().graph.pending.find(a => a.intent.kind === "start");
      if (!action) return snapshot("unchanged");
      const claimed = store.claim(action.id, facts(host));
      if (!claimed || claimed.intent.kind !== "start") return snapshot("unchanged");
      const { attempt, grant } = claimed.intent;
      inFlight.add(task);
      try {
        const paused = await ctx.paseo.schedules.pause(scheduleId);
        if (paused.id !== scheduleId || paused.status !== "paused") throw new Error("Missing pause result");
      } catch {
        apply("unconfirmed", host, { kind: "receipt", action: action.id, evidence: "unknown" });
        return snapshot("unconfirmed");
      } finally {
        inFlight.delete(task);
      }
      transaction(db, () => {
        const done = apply("settle", target, { kind: "report", attempt, grant, outcome: "succeeded", result: "paused" });
        if (done.outcome !== "applied" || apply("release", host, { kind: "release", grant }).outcome !== "applied") {
          throw new Error("Stale pause confirmation");
        }
      });
      return snapshot("executed");
    } finally {
      store.close();
    }
  }
  server.handle(control, operate);
  server.handle(watch, async (input, ctx) => {
    const item = await operate({ ...input, op: "inspect" }, ctx);
    await ctx.push(item);
    if (!ctx.signal.aborted) {
      await new Promise<void>(resolve => ctx.signal.addEventListener("abort", () => resolve(), { once: true }));
    }
  });
  return () => db.close();
}
