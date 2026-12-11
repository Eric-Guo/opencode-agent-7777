import { createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { nexusPromptText, promptFromQueuedText } from "../../composer/prompt"
import type { ComposerPersistedState } from "../../composer/types"
import { request, type ChatController } from "../../nexus/controller"

export function createQueueEdit(chat: ChatController, focus: () => void) {
  const [edit, setEdit] = createSignal<{
    id: string
    version: number
    owner: AbortSignal
    draft: ReturnType<typeof createStore<ComposerPersistedState>>
  }>()
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal("")

  function clear() {
    edit()?.owner.removeEventListener("abort", clear)
    setEdit(undefined)
    setSaving(false)
    setError("")
  }

  function cancel() {
    if (saving()) return
    clear()
    focus()
  }

  function start(id: string) {
    const input = chat.s.snapshot.pending.find((item) => item.id === id)
    if (!chat.writable() || chat.s.sending || saving() || !input?.editable || input.version === undefined) return false
    if (id !== edit()?.id || input.version !== edit()?.version) {
      clear()
      const owner = chat.selectionSignal()
      const draft = createStore<ComposerPersistedState>({
        prompt: promptFromQueuedText(input.text),
        cursor: input.text.length,
        context: { items: [] },
      })
      setEdit({ id, version: input.version, owner, draft })
      owner.addEventListener("abort", clear, { once: true })
    }
    focus()
    return true
  }

  async function save() {
    const current = edit()
    if (!current || saving() || !chat.writable() || chat.s.sending) return
    const text = nexusPromptText(current.draft[0].prompt)
    if (!text.trim()) return cancel()
    setSaving(true)
    setError("")
    try {
      await request(
        "/chats/" + encodeURIComponent(chat.s.id) + "/edit-input",
        chat.s.connection!.scope,
        { id: current.id, version: current.version, text },
        AbortSignal.any([current.owner, AbortSignal.timeout(30_000)]),
      )
      if (edit() !== current) return
      await chat.refresh()
      if (edit() !== current) return
      clear()
      focus()
    } catch (err) {
      if (edit() !== current) return
      setError(err instanceof Error ? err.message : String(err))
      await chat.refresh()
    } finally {
      if (edit() === current) setSaving(false)
    }
  }
  return { edit, saving, error, start, save, cancel }
}
