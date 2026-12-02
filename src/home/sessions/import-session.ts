import { showToast } from "@opencode/ui/toast"
import { createSignal, onCleanup } from "solid-js"
import { request, type createChatController } from "@/nexus/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { bounded } from "@/runtime/server/operation"
import { readableError } from "@/shell/errors/readable"
import { readTranscript } from "./import-transcript"

export function createSessionImport(chat: ReturnType<typeof createChatController>, refresh: VoidFunction) {
  const language = useLanguage()
  const [busy, setBusy] = createSignal(false)
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())

  function choose(input: HTMLInputElement) {
    const scope = chat.s.connection?.scope
    if (!scope || busy()) return
    const signal = AbortSignal.any([chat.selectionSignal(), lifetime.signal])
    const current = () => !signal.aborted && chat.s.connection?.scope === scope
    input.value = ""
    input.onchange = async () => {
      input.onchange = null
      const file = input.files?.[0]
      if (!file || !current() || busy()) return
      setBusy(true)
      try {
        const result = await bounded(
          async (attempt) => {
            const text = await file.text()
            const transcript = readTranscript(text, language.t("session.import.invalid"))
            const bytes = new TextEncoder().encode(text)
            const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
            const key = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")
            attempt.throwIfAborted()
            if (!current()) return
            const receipt = await request<{ id: string }>("/chats/import", scope, { ...transcript, key }, attempt)
            return transcript.title || receipt.id
          },
          { signal },
        )
        if (!result || !current()) return
        refresh()
        showToast({ variant: "success", title: language.t("session.import.success"), description: result })
      } catch (error) {
        if (current())
          showToast({ variant: "error", title: language.t("session.import.failed"), description: readableError(error) })
      } finally {
        setBusy(false)
      }
    }
    input.click()
  }
  return { busy, choose }
}
