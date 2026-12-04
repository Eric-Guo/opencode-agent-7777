import { showToast, toaster } from "@opencode/ui/toast"
import { createEffect, createSignal, on, onCleanup } from "solid-js"
import type { ConversationTarget } from "@/nexus/chat"
import { request, type ChatController } from "@/nexus/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { readableError } from "@/shell/errors/readable"

export function createSessionTitleRegenerator(chat: ChatController) {
  const language = useLanguage()
  const [runs, setRuns] = createSignal(new Map<string, AbortController>())
  const [saved, setSaved] = createSignal(0)
  const key = (target: ConversationTarget) => JSON.stringify([target.scope, target.id])
  const cancel = () => {
    for (const controller of runs().values()) controller.abort()
  }
  createEffect(on(() => chat.s.connection?.scope, cancel, { defer: true }))
  onCleanup(cancel)

  async function regenerate(target: ConversationTarget, title: string) {
    const id = key(target)
    if (target.scope !== chat.s.connection?.scope || runs().has(id)) return
    const controller = new AbortController()
    setRuns((current) => new Map(current).set(id, controller))
    const notice = showToast({ variant: "loading", title: language.t("session.title.regenerating"), persistent: true })
    try {
      const result = await request<{ changed: boolean; title: string }>(
        "/chats/" + encodeURIComponent(target.id) + "/regenerate-title",
        target.scope,
        { title },
        AbortSignal.any([controller.signal, AbortSignal.timeout(70_000)]),
      )
      if (controller.signal.aborted || target.scope !== chat.s.connection?.scope) return
      setSaved((revision) => revision + 1)
      if (target.id === chat.s.id) {
        await chat.refresh()
        if (target.id === chat.s.id && (chat.s.accessDenied || chat.s.snapshot.detail?.title !== result.title)) return
      }
      if (!controller.signal.aborted)
        showToast({
          variant: result.changed ? "success" : undefined,
          title: language.t(result.changed ? "session.title.updated" : "session.title.unchanged"),
          description: result.title,
        })
    } catch (error) {
      if (!controller.signal.aborted) {
        if (target.id === chat.s.id && target.scope === chat.s.connection?.scope) void chat.refresh()
        showToast({ variant: "error", title: language.t("session.title.failed"), description: readableError(error) })
      }
    } finally {
      toaster.dismiss(notice)
      setRuns((current) => {
        const next = new Map(current)
        next.delete(id)
        return next
      })
    }
  }

  return {
    regenerate,
    saved,
    busy: (target: ConversationTarget) => runs().has(key(target)),
    retire: (target: ConversationTarget) => runs().get(key(target))?.abort(),
  }
}
