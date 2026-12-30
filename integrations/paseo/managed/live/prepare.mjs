import { settingsRpc } from "@getpaseo/plugin";

export async function activate(admin, pluginId) {
  const { reset } = settingsRpc("installation");
  const response = await admin.invokePluginRpc(pluginId, reset.name, { revision: "missing" });
  const result = reset.output.parse(response);
  if (result.status !== "saved" || !result.values?.id) throw new Error("Activation failed");
  return result.values;
}
