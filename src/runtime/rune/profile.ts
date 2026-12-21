import { AGENT_DEFAULT_CONFIG, type AgentDefaultConfig } from "@/new-session/agent-default-config"
import type { channel } from "./channel"
import { origin } from "./operations"

type Bootstrap = {
  directory: string
  session?: string
  settings: AgentDefaultConfig
  entries: Record<string, string>
}

export async function profile(transport: ReturnType<typeof channel>, failed: () => void) {
  const response = await transport.request({ op: "bootstrap" })
  if (!response.ok) throw new Error("Access unavailable")
  const input: Bootstrap = await response.json()
  const settings = input.settings
  const agent = settings.localAgent
  if (!input.directory || !["7777", "cybros-bi"].includes(agent)) throw new Error("Missing Sigma destination")
  const keys = settings.storageKeys ?? AGENT_DEFAULT_CONFIG.storageKeys
  const values = new Map(Object.entries(input.entries))
  values.set(keys.sessionDirectory, input.directory)
  if (input.session && values.get(keys.sessionID) !== input.session) {
    values.set(keys.sessionID, input.session)
    values.delete(keys.promptDraft)
  }

  // Each acknowledged snapshot precedes the next. Coalesce keystrokes during a write.
  let dirty = false
  let saving = false
  async function save() {
    dirty = true
    if (saving) return
    saving = true
    try {
      while (dirty) {
        dirty = false
        const response = await transport.request({ op: "save", body: Object.fromEntries(values) })
        if (!response.ok) throw new Error("Draft unavailable")
      }
    } catch {
      failed()
    } finally {
      saving = false
    }
  }
  return {
    server: {
      url: origin,
      localAgent: agent,
      welcomeText: settings.welcomeText ?? (agent === "7777" ? AGENT_DEFAULT_CONFIG.welcomeText : "Cybros BI"),
      suggestedQuestions: settings.suggestedQuestions ?? [],
      storageKeys: keys,
    },
    fetch: transport.transport(input.directory),
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem(key: string, value: string) {
        if (values.get(key) === value) return
        values.set(key, value)
        void save()
      },
      removeItem(key: string) {
        if (values.delete(key)) void save()
      },
    },
  }
}
