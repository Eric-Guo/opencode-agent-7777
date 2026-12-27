import { discover } from "@opencode/client/service"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { desktopConnection } from "./desktop-config"
import type { BridgeConfig } from "./middleware"
import { BridgeError } from "./nexus"

const appData =
  process.platform === "darwin"
    ? join(homedir(), "Library/Application Support")
    : process.platform === "win32"
      ? process.env.APPDATA
      : undefined

// Only the active Desktop's config opts in. Ordinary CLI registrations still
// go through the SDK's live service discovery.
export function isDesktopConfig(file: string | undefined, data = appData) {
  if (!file || !data) return false
  const base = join(data, "ai.opencode.desktop")
  const account = existsSync(join(base, "accounts")) ? join(base, "accounts/active") : base
  return file === join(account, "managed/config/opencode/service-eric_dev.json")
}

export function standaloneConfig(env: Record<string, string>): BridgeConfig {
  const url = URL.parse(env.NEXUS_URL)
  if (!url || !["https:", "http:"].includes(url.protocol))
    throw new BridgeError(503, "Set NEXUS_URL to the Nexus origin in Vite.")

  const file = env.OPENCODE_SERVICE_FILE
  return {
    token: env.NEXUS_MEMBER_TOKEN || undefined,
    native: {
      origin: url.origin,
      async connection() {
        if (file && isDesktopConfig(file)) return desktopConnection(await readFile(file, "utf8").catch(() => ""))
        const service = await discover({ file }).catch(() => undefined)
        if (!service?.auth)
          throw new BridgeError(
            503,
            "Start the authenticated OpenCode service and check OPENCODE_SERVICE_FILE in Vite.",
          )
        return { url: service.url, password: service.auth.password }
      },
    },
  }
}
