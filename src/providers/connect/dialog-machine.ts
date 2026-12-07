import type { IntegrationInfo } from "@opencode/client/promise"
import { providerAccounts, providerEnvironment } from "@/settings/providers/accounts"
import type { ConnectionScreen, ConnectMethod } from "./types"

export type Operation = { id: number; integrationID: string }

export function nextOperation(previous: number, integrationID: string): Operation {
  return { id: previous + 1, integrationID }
}

export function connectMethods(integration: IntegrationInfo | undefined): ConnectMethod[] {
  return (
    integration?.methods.filter(
      (method): method is ConnectMethod =>
        method.type === "key" || method.type === "oauth" || method.type === "external" || method.type === "command",
    ) ?? []
  )
}

export function detailScreen(integration: IntegrationInfo): ConnectionScreen {
  if (providerAccounts(integration).length || providerEnvironment(integration).length) return "accounts"
  return "methods"
}

export function backScreen(screen: ConnectionScreen, returnTo: "accounts" | "picker"): ConnectionScreen {
  if (screen === "methods") return returnTo
  if (screen === "accounts" || screen === "loading" || screen === "detail-error") return "picker"
  if (screen === "picker" || screen === "retired") return screen
  return "methods"
}
