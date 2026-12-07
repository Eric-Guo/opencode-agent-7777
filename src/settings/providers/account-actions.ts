import type { IntegrationInfo, OpenCodeClient } from "@opencode/client/promise"
import { providerAccounts } from "./accounts"
import type { AccountAction } from "../../providers/connect/types"

export type CredentialMutation = { action: AccountAction; label?: string }

export function accountWrite(api: OpenCodeClient, mutation: CredentialMutation, signal: AbortSignal) {
  const { action, label } = mutation
  const credentialID = action.account.id
  if (action.kind === "activate") return api.credential.activate({ credentialID }, { signal })
  if (action.kind === "remove") return api.credential.remove({ credentialID }, { signal })
  return api.credential.update({ credentialID, label: label! }, { signal })
}

export function accountChanged(detail: IntegrationInfo, mutation: CredentialMutation) {
  const accounts = providerAccounts(detail)
  const account = accounts.find((row) => row.id === mutation.action.account.id)
  if (mutation.action.kind === "remove") return account === undefined
  if (mutation.action.kind === "activate") return !!account && accounts[0]?.id === account.id
  return !!account && account.label === mutation.label
}
