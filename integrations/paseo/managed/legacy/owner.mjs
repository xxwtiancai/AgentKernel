import { createTeam, session, canonical } from "agentkernel-scheduler/v2";
import { sqlite } from "agentkernel-scheduler/sqlite";

async function ownerSession(client, serverId) {
  const { sessions } = await client.listConnectedClients();
  const current = sessions.filter(item => item.isCurrentSession);
  const [owner] = current;
  if (current.length !== 1 || !owner.sessionId || owner.socketCount !== 1 ||
      owner.principalId !== "owner" || owner.authMethod !== "local_credential" ||
      owner.transport !== "local_ipc" || owner.viaSessionId ||
      !owner.permissions.includes("automation.manage") ||
      client.getLastServerInfoMessage()?.serverId !== serverId) {
    throw new Error("Verified local owner required");
  }
  return owner.sessionId;
}

// The embedding application owns the connection, installation ID and private SQLite file.
// A legacy plugin request must never select any of these values.
export async function openOwnerBridge(client, { serverId, installation, path }) {
  if (![serverId, installation, path].every(v => typeof v === "string" && v.trim())) {
    throw new TypeError("Missing owner binding");
  }
  const sessionId = await ownerSession(client, serverId);
  const scope = canonical(["paseo.owner", serverId, installation]);
  async function verify() {
    if (await ownerSession(client, serverId) !== sessionId) throw new Error("Owner connection changed");
  }
  const team = createTeam({
    scope, store: sqlite(path),
    agents: {
      pause: session({
        id: scope,
        async run(id) {
          await verify();
          const response = await client.schedulePause({ id });
          if (response.error || response.schedule?.id !== id || response.schedule.status !== "paused") {
            throw new Error("Unconfirmed schedule pause");
          }
          return response.schedule.status;
        },
      }),
    },
  });
  return {
    async pause(key, id) {
      if (![key, id].every(v => typeof v === "string" && v.trim())) throw new TypeError("Missing operation");
      await verify();
      const task = await team.delegate({ to: "pause", key, input: id });
      return { task: task.id, state: await task.result() };
    },
    close: team.close,
  };
}
