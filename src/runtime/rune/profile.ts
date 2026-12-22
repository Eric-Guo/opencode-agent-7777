import { AGENT_DEFAULT_CONFIG, type AgentDefaultConfig } from "@/new-session/agent-default-config"
import { DEFAULT_SESSION_DIRECTORY_NAME } from "@/constants/session"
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
  const keys = settings.storageKeys
  const expected = AGENT_DEFAULT_CONFIG.storageKeys
  if (
    agent !== "plm-meeting" ||
    !input.directory.startsWith("/") ||
    !input.directory.endsWith("/" + DEFAULT_SESSION_DIRECTORY_NAME) ||
    keys?.sessionID !== expected.sessionID ||
    keys.sessionDirectory !== expected.sessionDirectory ||
    keys.promptDraft !== expected.promptDraft ||
    !settings.welcomeText?.trim()
  )
    throw new Error("Missing Meeting destination")
  const values = new Map(Object.entries(input.entries))
  values.set(keys.sessionDirectory, input.directory)

  // The legacy slot always belongs to the saved selection (or the fresh composer).
  // Move the encoded draft intact, including inline files and admission receipts.
  function slot(id?: string) {
    return id ? `${keys.promptDraft}:session:${id}` : `${keys.promptDraft}:new`
  }
  function move(id?: string, created = false) {
    const previous = values.get(keys.sessionID)
    if (previous === id) return false
    // On first send the fresh composer becomes the new session. Any typing
    // during creation must follow it, without leaving a second fresh copy.
    if (!created || previous) {
      const active = values.get(keys.promptDraft)
      if (active) values.set(slot(previous), active)
      const next = values.get(slot(id))
      values.delete(slot(id))
      if (next) values.set(keys.promptDraft, next)
      else values.delete(keys.promptDraft)
    }
    if (id) values.set(keys.sessionID, id)
    else values.delete(keys.sessionID)
    return true
  }

  // Keep only the latest snapshot. A failed older write must not strand an edit
  // that arrived while it was in flight. A failed latest revision waits for retry.
  let revision = input.session && move(input.session) ? 1 : 0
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
    // Activation synchronously restores the composer, including any fork seed.
    // Don't publish an intermediate selection before that write.
    queueMicrotask(flush)
  }
  function select(id?: string, created?: boolean) {
    if (move(id, created)) changed()
    else if (revision !== saved) queueMicrotask(flush)
  }
  function removed(id: string) {
    const recovered = values.delete("sigma.stop:" + id)
    if (values.get(keys.sessionID) !== id) {
      if (values.delete(slot(id)) || recovered) changed()
      return
    }
    values.delete(keys.promptDraft)
    select()
  }
  return {
    flush,
    select,
    removed,
    server: {
      url: origin,
      localAgent: agent,
      welcomeText: settings.welcomeText,
      suggestedQuestions: settings.suggestedQuestions ?? [],
      storageKeys: keys,
    },
    fetch: transport.transport(input.directory, agent),
    meetingRequest(op: string, item?: string, session?: string) {
      return transport.request({ op, item, session })
    },
    async uploadAudio(file: File, signal: AbortSignal) {
      if (file.size > 24 * 1024 * 1024 - 1024) throw new Error("Audio attachment exceeds the Rune upload limit")
      const extension = file.name.split(".").at(-1)?.toLowerCase()
      const base64 = new Uint8Array(await file.arrayBuffer()).toBase64()
      const response = await transport.request({ op: "meetingUploadAudio", body: { extension, base64 } }, signal)
      if (!response.ok) throw new Error("Could not save audio in the Meeting workspace")
      const { path } = await response.json()
      return path as string
    },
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
