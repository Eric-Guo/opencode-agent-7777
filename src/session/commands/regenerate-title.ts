import { showToast, toaster, type ToastOptions } from "@opencode/ui/toast"
import { createEffect, createSignal, on, onCleanup, untrack } from "solid-js"
import type { ConversationTarget } from "@/nexus/chat"
import { publishConversationMetadata } from "@/nexus/conversation-metadata"
import { request, type ChatController } from "@/nexus/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { bounded } from "@/runtime/server/operation"
import { readableError } from "@/shell/errors/readable"
import {
  createSessionTitleRegenerateState,
  findSessionTitleRegeneration,
  transitionSessionTitleRegenerate,
  type SessionTitleRegenerateEvent,
} from "./regenerate-title-machine"

type Generation = {
  controller: AbortController
  notification?: ReturnType<typeof showToast>
}

export function createSessionTitleRegenerator(chat: ChatController) {
  const language = useLanguage()
  const [state, setState] = createSignal(createSessionTitleRegenerateState())
  const [saved, setSaved] = createSignal(0)
  const resources = new Map<number, Generation>()
  const find = (target: ConversationTarget) => findSessionTitleRegeneration(state(), target)

  function dismissUnused(notification: ReturnType<typeof showToast>) {
    // Concurrent attempts can share a loading toast with the same content.
    if (Array.from(resources.values()).some((run) => run.notification === notification)) return
    toaster.dismiss(notification)
  }

  function release(attempt: number) {
    const run = resources.get(attempt)
    if (!run) return
    resources.delete(attempt)
    run.controller.abort()
    if (run.notification !== undefined) dismissUnused(run.notification)
  }

  function dispatch(event: Exclude<SessionTitleRegenerateEvent, { type: "requested" }>) {
    const previous = untrack(state)
    const next = transitionSessionTitleRegenerate(previous, event)
    if (next === previous || previous.status === "disposed") return
    setState(next)
    for (const entry of previous.entries) {
      if (findSessionTitleRegeneration(next, entry)?.attempt !== entry.attempt) release(entry.attempt)
    }
  }

  createEffect(
    on(
      () => chat.s.connection?.scope,
      (scope) => dispatch({ type: "scopeChanged", scope }),
    ),
  )
  onCleanup(() => dispatch({ type: "disposed" }))

  async function regenerate(target: ConversationTarget, title: string) {
    if (target.scope !== chat.s.connection?.scope) return
    const previous = untrack(state)
    const next = transitionSessionTitleRegenerate(previous, { type: "requested", target })
    if (next === previous) return
    const entry = findSessionTitleRegeneration(next, target)
    if (!entry) return
    const { attempt } = entry
    const run: Generation = { controller: new AbortController() }
    const inScope = () => target.scope === chat.s.connection?.scope
    const publishable = () =>
      inScope() && !run.controller.signal.aborted && untrack(() => find(target)?.attempt) === attempt
    resources.set(attempt, run)
    setState(next)

    let notice: ToastOptions | undefined
    try {
      if (!publishable()) return
      const notification = showToast({
        variant: "loading",
        title: language.t("session.title.regenerating"),
        persistent: true,
      })
      if (resources.get(attempt) === run) run.notification = notification
      else dismissUnused(notification)
      if (!publishable()) return

      const result = await bounded(
        (signal) =>
          request<{ changed: boolean; title: string }>(
            "/chats/" + encodeURIComponent(target.id) + "/regenerate-title",
            target.scope,
            { title },
            signal,
          ),
        { signal: run.controller.signal, timeoutMs: 70_000 },
      )
      if (!publishable()) return
      if (result.changed) publishConversationMetadata({ ...target, type: "renamed", title: result.title })
      setSaved((revision) => revision + 1)
      if (target.id === chat.s.id) {
        await chat.refresh()
        if (target.id === chat.s.id && (chat.s.accessDenied || chat.s.snapshot.detail?.title !== result.title)) return
      }
      notice = {
        variant: result.changed ? "success" : undefined,
        title: language.t(result.changed ? "session.title.updated" : "session.title.unchanged"),
        description: result.title,
      }
    } catch (error) {
      if (!publishable()) return
      if (target.id === chat.s.id) void chat.refresh()
      notice = { variant: "error", title: language.t("session.title.failed"), description: readableError(error) }
    } finally {
      const notify = publishable()
      dispatch({ type: "finished", attempt })
      if (notify && inScope() && untrack(state).status === "active" && notice) showToast(notice)
    }
  }

  return {
    regenerate,
    saved,
    busy: (target: ConversationTarget) => !!find(target),
    retire(target: ConversationTarget) {
      const entry = untrack(() => find(target))
      if (entry) dispatch({ type: "retired", attempt: entry.attempt })
    },
  }
}
