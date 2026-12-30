import { selectWork } from "agentkernel-scheduler/v2";
import type { computeNotificationPlan, NotificationPlan } from "./agent-attention-policy.js";
import type { NotificationEvent } from "./notifications/internal/notification-content.js";

type Snapshot = Parameters<typeof computeNotificationPlan>[0];

function selectRecipient(account: string, { allStates, focusTarget, pushEligible, nowMs }: Snapshot, expiry: number): NotificationPlan {
  const candidates = allStates.map((state, order) => {
    const seen = state.lastActivityAtMs;
    const active = seen !== null && Number.isSafeInteger(seen) && seen >= 0;
    const at = active ? Math.min(nowMs, seen) : 0;
    const watching = state.appVisible && focusTarget?.kind === "agent" &&
      state.focusedAgentId === focusTarget.id;
    return {
      id: String(order), order, tenant: account, parent: "notification",
      priority: watching ? Number.MAX_SAFE_INTEGER : at, enqueuedAtMs: at,
      ...(active ? { expiresAtMs: at + expiry + 1 } : { blocked: "no_activity" }),
      needs: [{ pool: "in-app", units: 1 }],
    };
  });
  const { selected } = selectWork(candidates, [{ id: "in-app", capacity: 1, used: 0 }],
    { policy: "priority", nowMs });
  if (selected === undefined) {
    return { inAppRecipientIndex: null, shouldPush: pushEligible, suppressedByFocus: false };
  }
  const index = Number(selected);
  const suppress = candidates[index]!.priority === Number.MAX_SAFE_INTEGER;
  return { inAppRecipientIndex: suppress ? null : index, shouldPush: false, suppressedByFocus: suppress };
}

export function notificationPolicy(pluginId: string | undefined, initial = "native") {
  function mode(value: string) {
    if (!["native", "shadow", "managed"].includes(value) ||
        (value !== "native" && (typeof pluginId !== "string" || !pluginId.trim()))) {
      throw new TypeError("Invalid notification mode or scope");
    }
    return value;
  }
  let current = mode(initial);
  let generation = 0;
  function verify(expected: number) {
    if (expected !== generation) {
      throw Object.assign(new Error("Notification policy changed"), { code: "stale" });
    }
  }
  return {
    switchMode(expected: number, next: string) {
      verify(expected);
      current = mode(next);
      return ++generation;
    },
    choose(event: NotificationEvent, account: string, input: Snapshot, expiry: number,
      native: typeof computeNotificationPlan) {
      if (event.type !== "plugin.notification" || event.payload.pluginId !== pluginId ||
          current === "native") return native(input);
      const expected = generation;
      if (current === "shadow") {
        const result = native(input);
        try {
          selectRecipient(account, input, expiry);
        } catch {
          // A rejected projection must not suppress a native notification.
        }
        verify(expected);
        return result;
      }
      const candidate = selectRecipient(account, input, expiry);
      verify(expected);
      return candidate;
    },
  };
}
