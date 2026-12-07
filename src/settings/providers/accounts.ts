import type { ConnectionCredentialInfo, ConnectionEnvInfo, IntegrationInfo } from "@opencode/client/promise"

export function providerAccounts(integration: IntegrationInfo) {
  return integration.connections.filter(
    (connection): connection is ConnectionCredentialInfo => connection.type === "credential",
  )
}

export function providerEnvironment(integration: IntegrationInfo) {
  const env = new Map<string, ConnectionEnvInfo>()
  for (const connection of integration.connections) {
    if (connection.type === "env") env.set(connection.name, connection)
  }
  for (const method of integration.methods) {
    if (method.type !== "env") continue
    for (const name of method.names) {
      if (!env.has(name)) env.set(name, { type: "env", name })
    }
  }
  return [...env.values()]
}
