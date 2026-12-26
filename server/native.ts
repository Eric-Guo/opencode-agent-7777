import { OpenCode } from "@opencode/client/promise"

export type ServiceConnection = { url: string; password: string | null; managedRelay?: true }

export function nexusService(connection: ServiceConnection) {
  // The desktop relay checks the main process on each socket. Standalone discovery still needs Basic auth.
  if (connection.managedRelay && connection.password === null && /^http:\/\/127\.0\.0\.1:[1-9]\d*$/.test(connection.url))
    return OpenCode.make({ baseUrl: connection.url }).experimental.nexus
  if (!connection.password) throw new Error("The managed OpenCode service requires authentication.")
  return OpenCode.make({
    baseUrl: connection.url,
    headers: { authorization: "Basic " + Buffer.from("opencode:" + connection.password).toString("base64") },
  }).experimental.nexus
}
