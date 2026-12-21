import { rune } from "@/runtime/rune/state"
import { awaitDesktopInitialization } from "@/runtime/platform/platform-bridge"
import { AGENT_DEFAULT_CONFIG, type AgentStorageKeys } from "@/new-session/agent-default-config"

// Resolves the single server used by 7777 rather than exposing the main app's server registry context.

export type ServerInfo = {
  url: string
  localAgent: string
  welcomeText: string
  suggestedQuestions: string[]
  storageKeys?: AgentStorageKeys
  ssoJwtSecretKey?: string
  password?: string
}

function configuredServerUrl() {
  const port = import.meta.env.VITE_OPENCODE_SERVER_PORT
  if (!port) return

  const host = import.meta.env.VITE_OPENCODE_SERVER_HOST || location.hostname
  return `http://${host}:${port}`
}

export function resolveServer(): Promise<ServerInfo> {
  const host = rune()
  if (host) return Promise.resolve(host.server)
  const desktopInitialization = awaitDesktopInitialization()
  if (desktopInitialization) {
    return desktopInitialization.then((data) => ({
      url: data.url,
      localAgent: data.localAgent ?? AGENT_DEFAULT_CONFIG.localAgent,
      welcomeText: data.welcomeText ?? AGENT_DEFAULT_CONFIG.welcomeText,
      suggestedQuestions: data.suggestedQuestions ?? AGENT_DEFAULT_CONFIG.suggestedQuestions,
      storageKeys: data.storageKeys ?? AGENT_DEFAULT_CONFIG.storageKeys,
      ssoJwtSecretKey: data.ssoJwtSecretKey,
      password: data.password ?? undefined,
    }))
  }

  if (import.meta.env.DEV) {
    return Promise.resolve({ url: location.origin, ...AGENT_DEFAULT_CONFIG })
  }

  return Promise.resolve({ url: configuredServerUrl() ?? location.origin, ...AGENT_DEFAULT_CONFIG })
}
