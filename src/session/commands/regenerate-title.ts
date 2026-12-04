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
  renameRevision: number
}

export function createSessionTitleRegenerator(saved: () => void) {
  const language = useLanguage()
  const [runs, setRuns] = createSignal<readonly Generation[]>([])
  let disposed = false
  const find = (sessionID: string, server = state.server) =>
    runs().find((run) => run.target.server === server && run.target.sessionID === sessionID)

  function retire(run: Generation) {
    setRuns((current) => current.filter((item) => item !== run))
    abort(run.controller)
    if (run.notification !== undefined) toaster.dismiss(run.notification)
  }

  const unlisten = sessionEvents.listen((event) => {
    if (event.type !== "session.deleted" && event.type !== "session.renamed") return
    const run = find(event.data.sessionID)
    if (!run) return
    if (event.location?.directory && !sameDirectory(event.location.directory, run.target.directory)) return
    if (event.type === "session.deleted") retire(run)
    else run.renameRevision++
  })
  onCleanup(() => {
    disposed = true
    unlisten()
    for (const run of runs()) retire(run)
  })

  async function regenerate(target: SessionTitleTarget) {
    const { server, directory, sessionID, api } = target
    const inScope = () => state.server === server && isCurrentDirectory(directory)
    if (disposed || !inScope() || untrack(() => find(sessionID, server))) return

    const runtime = currentRuntime()
    const previousTitle = runtime?.id === sessionID ? runtime.view().session?.title : target.title
    const run: Generation = { target, controller: new AbortController(), renameRevision: 0 }
    const signal = run.controller.signal
    const publishable = () => !signal.aborted && inScope()
    setRuns((current) => [...current, run])
    if (signal.aborted) return
    run.notification = showToast({
      variant: "loading",
      title: language.t("session.title.regenerating"),
      persistent: true,
    })

    let notice: ToastOptions | undefined
    try {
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
      const revision = run.renameRevision
      const info = await bounded((signal) => api.session.get({ sessionID }, { signal }), {
        signal,
        timeoutMs: TITLE_READ_TIMEOUT_MS,
      }).catch((error: unknown) => {
        throw writeError ?? error
      })
      if (!publishable() || info.id !== sessionID || !sameDirectory(info.location.directory, directory)) return

      if (run.renameRevision !== revision) {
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
      retire(run)
      if (notify && !disposed && inScope() && notice) showToast(notice)
    }
  }

  return {
    busy: (sessionID: string) => !!find(sessionID),
    regenerate,
    retire(sessionID: string, server: ServerInfo) {
      const run = find(sessionID, server)
      if (run) retire(run)
    },
  }
}
