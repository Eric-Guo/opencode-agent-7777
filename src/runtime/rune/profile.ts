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

  // Keep only the latest snapshot. A failed older write must not strand an edit
  // that arrived while it was in flight. A failed latest revision waits for retry.
  let revision = 0
  let saved = 0
  let writer: Promise<boolean> | undefined
  let denied = false
  let failedRevision = 0
  async function drain() {
    while (saved !== revision) {
      const sending = revision
      const response = await transport.request({ op: "save", body: Object.fromEntries(values) }).catch(() => undefined)
      if (response?.ok) {
        saved = sending
        continue
      }
      denied = response?.status === 403 || response?.status === 401
      if (!denied && sending !== revision) continue
      failedRevision = sending
      failed()
      return false
    }
    return true
  }
  function flush(): Promise<boolean> {
    if (denied) return Promise.resolve(false)
    if (writer) return writer
    writer = drain().then((ok) => {
      writer = undefined
      return (ok ? saved : failedRevision) === revision ? ok : flush()
    })
    return writer
  }
  function changed() {
    revision++
    void flush()
  }
  function removed(id: string) {
    if (values.get(keys.sessionID) !== id) return
    values.delete(keys.sessionID)
    values.delete(keys.promptDraft)
    changed()
  }
  return {
    flush,
    removed,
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
        changed()
      },
      removeItem(key: string) {
        if (values.delete(key)) changed()
      },
    },
  }
}
