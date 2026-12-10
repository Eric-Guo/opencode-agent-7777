import { ClientError, type OpenCodeClient } from "@opencode/client/promise"
import { showToast, toaster, type ToastOptions } from "@opencode/ui/toast"
import { abort } from "@opencode/util/abort"
import { sameDirectory } from "@opencode/util/path"
import { createSignal, onCleanup, untrack } from "solid-js"
import { refreshRecentSessions } from "@/home/sessions/directory-sync-recent-compact"
import { useLanguage } from "@/runtime/i18n/language"
import { bounded, OperationTimeoutError } from "@/runtime/server/operation"
import type { ServerInfo } from "@/runtime/server/resolver-compact"
import { currentRuntime, isCurrentDirectory, state } from "@/runtime/server/session-store-compact"
import { sessionEvents } from "@/runtime/server/sync-session-compact"
import { readableError } from "@/shell/errors/readable"
import {
  createSessionTitleRegenerateState,
  findSessionTitleRegeneration,
  type SessionTitleRegenerateEvent,
  transitionSessionTitleRegenerate,
} from "./regenerate-title-machine"

const GENERATION_TIMEOUT_MS = 60_000
const TITLE_READ_TIMEOUT_MS = 15_000

export type SessionTitleTarget = {
  server: ServerInfo
  directory: string
  sessionID: string
  title?: string
  api: OpenCodeClient
}

type Generation = {
  target: SessionTitleTarget
  controller: AbortController
  notification?: ReturnType<typeof showToast>
}

export function createSessionTitleRegenerator(saved: () => void) {
  const language = useLanguage()
  const [generationState, setGenerationState] = createSignal(createSessionTitleRegenerateState())
  const resources = new Map<number, Generation>()
  const find = (sessionID: string, server = state.server) =>
    server && findSessionTitleRegeneration(generationState(), server, sessionID)

  function dismissUnused(notification: ReturnType<typeof showToast>) {
    // Identical loading toasts can share an ID across pending attempts.
    for (const run of resources.values()) {
      if (run.notification === notification) return
    }
    toaster.dismiss(notification)
  }

  function release(attempt: number) {
    const run = resources.get(attempt)
    if (!run) return
    resources.delete(attempt)
    abort(run.controller)
    if (run.notification !== undefined) dismissUnused(run.notification)
  }

  function dispatch(event: Exclude<SessionTitleRegenerateEvent, { type: "requested" }>) {
    const next = transitionSessionTitleRegenerate(untrack(generationState), event)
    setGenerationState(next.state)
    for (const effect of next.effects) {
      if (effect.type === "abort") release(effect.attempt)
    }
  }

  const unlisten = sessionEvents.listen((event) => {
    if (event.type !== "session.deleted" && event.type !== "session.renamed") return
    const entry = untrack(() => find(event.data.sessionID))
    if (!entry) return
    const run = resources.get(entry.attempt)
    if (!run) return
    if (event.location?.directory && !sameDirectory(event.location.directory, run.target.directory)) return
    dispatch({ type: event.type === "session.deleted" ? "retired" : "renamed", attempt: entry.attempt })
  })
  onCleanup(() => {
    unlisten()
    dispatch({ type: "disposed" })
  })

  async function regenerate(target: SessionTitleTarget) {
    const { server, directory, sessionID, api } = target
    const inScope = () => state.server === server && isCurrentDirectory(directory)
    if (!inScope()) return
    const next = transitionSessionTitleRegenerate(untrack(generationState), { type: "requested", server, sessionID })
    const effect = next.effects.find((effect) => effect.type === "run")
    if (!effect) return

    const runtime = currentRuntime()
    const previousTitle = runtime?.id === sessionID ? runtime.view().session?.title : target.title
    const { attempt } = effect
    const run: Generation = { target, controller: new AbortController() }
    const signal = run.controller.signal
    const currentEntry = () => untrack(() => find(sessionID, server))
    const publishable = () => !signal.aborted && currentEntry()?.attempt === attempt && inScope()
    // Reactive busy observers can retire or dispose the attempt as soon as its state is published.
    resources.set(attempt, run)
    setGenerationState(next.state)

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

      let writeError: OperationTimeoutError | ClientError | undefined
      try {
        // opencode2 asks the title model to name the saved conversation when the title is empty.
        await bounded((signal) => api.session.update({ sessionID, title: "" }, { signal }), {
          signal,
          timeoutMs: GENERATION_TIMEOUT_MS,
        })
      } catch (error) {
        if (signal.aborted) return
        if (
          !(error instanceof OperationTimeoutError || (error instanceof ClientError && error.reason === "Transport"))
        ) {
          throw error
        }
        writeError = error
      }
      if (!publishable()) return

      // The void response can arrive before the rename event, or the response can be lost after a commit.
      const active = currentRuntime()
      const originalTitle = active?.id === sessionID ? active.view().session?.title : undefined
      const revision = currentEntry()?.renameRevision
      const info = await bounded((signal) => api.session.get({ sessionID }, { signal }), {
        signal,
        timeoutMs: TITLE_READ_TIMEOUT_MS,
      }).catch((error: unknown) => {
        throw writeError ?? error
      })
      if (!publishable() || info.id !== sessionID || !sameDirectory(info.location.directory, directory)) return

      if (currentEntry()?.renameRevision !== revision) {
        // The live event is already being applied. Refresh lists without reporting a stale read as the outcome.
        void refreshRecentSessions()
        saved()
        return
      }
      const title = info.title
      if (!title?.trim() || title === previousTitle) {
        if (writeError) throw writeError
        notice = { title: language.t("session.title.unchanged") }
        return
      }
      const attached = currentRuntime()
      if (attached?.id === sessionID) {
        const current = attached.view().session
        const expected = attached === active ? originalTitle : previousTitle
        if (current && current.title === expected && current.title !== title) attached.setSession({ ...current, title })
      }
      if (!publishable()) return
      void refreshRecentSessions()
      saved()
      notice = { variant: "success", title: language.t("session.title.updated"), description: title }
    } catch (error) {
      if (!publishable()) return
      notice = { variant: "error", title: language.t("session.title.failed"), description: readableError(error) }
    } finally {
      const notify = publishable()
      dispatch({ type: "finished", attempt })
      release(attempt)
      if (notify && untrack(generationState).status === "active" && inScope() && notice) showToast(notice)
    }
  }

  return {
    busy: (sessionID: string) => !!find(sessionID),
    regenerate,
    retire(sessionID: string, server: ServerInfo) {
      const entry = untrack(() => find(sessionID, server))
      if (entry) dispatch({ type: "retired", attempt: entry.attempt })
    },
  }
}
