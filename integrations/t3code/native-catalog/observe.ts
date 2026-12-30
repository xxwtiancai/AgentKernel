// Appended to a copy of the upstream AgentContextBudget fixture in the job's disposable directory.
import { writeFileSync } from "node:fs";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { resolveT3McpToolId, T3_MCP_TOOL_NAMES } from "@t3tools/shared/t3McpToolPresentation";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as HttpRouter from "effect/http/HttpRouter";

type Profile = McpInvocationContext.McpInvocationScope;
const protocol = "2026-07-28";
const method = "tools/list";
const mode = process.env.CATALOG_MODE;
const source = process.env.CATALOG_SOURCE;
const destination = process.env.CATALOG_PATH;
if (!destination || !source || (mode !== "full" && mode !== "defaults")) throw new Error("Missing catalog inputs");

const roles = ["parent", "child", "outside", "linked"] as const;
type Role = typeof roles[number];
function profile(role: Role, write = role === "linked"): Profile {
  const internal = role === "parent" || role === "child";
  return {
    environmentId: EnvironmentId.make("catalog"),
    requestNamespace: "catalog-" + role,
    capabilities: new Set(["orchestration", "background-wait", "worktree", "device", "pull-requests", "issues", "preview"]),
    issuedAt: 0,
    thread: internal ? {
      threadId: ThreadId.make("catalog-thread"),
      providerSessionId: "catalog-" + role,
      providerInstanceId: ProviderInstanceId.make("codex"),
      subagent: role === "child",
    } : undefined,
    client: internal ? undefined : {
      sessionId: "catalog-" + role, label: "catalog", linked: role === "linked",
      access: write ? "full-access" : "read-only",
    },
    linkedEnvironments: true,
    agentFeedback: "on-request",
    threadGroups: mode === "full",
    forge: internal ? true : undefined,
  };
}

// The optional feature is read when the registrations are built, before any caller exists.
// Keep the original fixture's inherited value alongside the native parser's explicit input.
const widgets: Record<string, boolean | null> = {};
const catalog = Layer.unwrap(Effect.gen(function* () {
  const inherited = yield* Effect.serviceOption(FeatureFlags.FeatureFlags);
  widgets.inherited = inherited._tag === "Some" ? inherited.value.homeWidgets : null;
  widgets.environment = (yield* FeatureFlags.resolve(process.env.T3CODE_FEATURE_FLAGS)).homeWidgets;
  const requested = yield* FeatureFlags.resolve(mode === "full" ? "home_widgets" : undefined);
  widgets.requested = requested.homeWidgets;
  const observe = Layer.effectDiscard(Effect.gen(function* () {
    widgets.registration = (yield* FeatureFlags.FeatureFlags).homeWidgets;
  }));
  return Layer.mergeAll(McpHttpServer.layerTools, McpHttpServer.layerToolSearch, observe).pipe(
    Layer.provide(Layer.succeed(FeatureFlags.FeatureFlags, requested)),
  );
}));

// A Request passed directly to the Effect router never opens a socket. Supply the caller
// as an Effect service, as for other in-process invocations. No token is issued or consumed.
const routes = McpServer.layerHttp({
  name: "T3 Code", version: "0.1.18", path: "/mcp",
  protocols: [McpProtocol.v2026_07_28],
  registrations: catalog.pipe(
    Layer.provide(PullRequestSyncReactor.layer),
    Layer.provide(layerPeersAndHandoff),
  ),
});

it("records native catalogs without invoking any tool", { timeout: 150_000 }, async () => {
  const app = HttpRouter.toWebHandler(routes, { disableLogger: true });
  const profiles: Record<string, string[]> = {};
  const pages: Record<string, number> = {};
  let id = 0;
  async function list(key: string, caller: Profile, headers: Record<string, string> = {}) {
    const observed: string[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const request = new Request("http://127.0.0.1/mcp", {
        method: "POST",
        headers: { accept: "application/json, text/event-stream", "content-type": "application/json",
          "mcp-method": method, "mcp-protocol-version": protocol, ...headers },
        body: JSON.stringify({
          jsonrpc: "2.0", id: ++id, method,
          params: { cursor, _meta: {
            "io.modelcontextprotocol/protocolVersion": protocol,
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": { name: "catalog", version: "1.0.0" },
          } },
        }),
      });
      const response = await app.handler(request, Context.make(McpInvocationContext.McpInvocationContext, caller));
      expect(response.status, key).toBe(200);
      const answer = await response.json() as {
        id: number;
        result?: { tools: Array<{ name: string }>; nextCursor?: string };
      };
      if (answer.id !== id || !Array.isArray(answer.result?.tools)) throw new Error("Missing tools for " + key);
      for (const tool of answer.result.tools) {
        if (typeof tool.name !== "string" || !/^[a-z][a-z0-9_]+$/.test(tool.name)) throw new Error("Invalid name");
        observed.push(tool.name);
      }
      cursor = answer.result.nextCursor;
      if (cursor !== undefined) {
        if (typeof cursor !== "string" || !cursor || cursors.has(cursor) || cursors.size >= 16) {
          throw new Error("Invalid pagination for " + key);
        }
        cursors.add(cursor);
      }
    } while (cursor !== undefined);
    profiles[key] = observed.sort();
    pages[key] = cursors.size + 1;
  }

  try {
    for (const role of roles) {
      await list(role, profile(role));
      if (mode === "defaults") await list(role + "NoFeedback", { ...profile(role), agentFeedback: "off" });
    }
    if (mode === "full") {
      const parent = profile("parent");
      await list("outsideWrite", profile("outside", true));
      await list("linkedRead", profile("linked", false));
      await list("deferred", { ...parent, toolExposure: "deferred" }, { "t3-tool-exposure": "deferred" });
      await list("proxy", { ...parent, toolExposure: "deferred-proxy" }, { "t3-tool-exposure": "deferred-proxy" });
      await list("direct", parent, { "t3-direct-tools": "1" });
      const capabilities = new Set(parent.capabilities);
      capabilities.delete("background-wait");
      await list("noBackground", { ...parent, capabilities });
      await list("noLinks", { ...parent, linkedEnvironments: false });
      await list("noForge", { ...parent, forge: false });
      await list("unknownForge", { ...parent, forge: undefined });
      await list("noGroups", { ...parent, threadGroups: false });
      await list("noFeedback", { ...parent, agentFeedback: "off" });
    }
    const names = [...new Set(Object.values(profiles).flat())].sort();
    const aliases = Object.fromEntries(names.map(name => [name, {
      bare: resolveT3McpToolId(name),
      mcp: resolveT3McpToolId("mcp__t3-code__" + name),
      direct: resolveT3McpToolId("t3-code-direct:" + name),
      opencode: resolveT3McpToolId("t3-code-catalog_thread_" + name),
      foreign: resolveT3McpToolId("mcp__different__" + name),
    }]));
    writeFileSync(destination, JSON.stringify({
      revision: source, protocol, mode, widgets, profiles, pages, aliases, displayNames: [...T3_MCP_TOOL_NAMES].sort(),
    }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  } finally {
    await app.dispose();
  }
});
