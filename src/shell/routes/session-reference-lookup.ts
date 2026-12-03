import type { OpenCodeEvent, SessionInfo } from "@opencode/client/promise"
import { sameDirectory } from "@opencode/util/path"
import { createSignal, onCleanup, untrack, type Signal } from "solid-js"
import { bounded } from "@/runtime/server/operation"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { state } from "@/runtime/server/session-store-compact"
import { sessionEvents } from "@/runtime/server/sync-session-compact"
import { sessionLabel } from "@/session/title"

type Entry =
  | { status: "loading"; rename?: string }
  | { status: "ready"; title?: string; parentID?: string }
  | { status: "unavailable" }

export function referenceAvailable(session: SessionInfo | undefined, id: string, directory: string) {
  return (
    session?.id === id && session.time.archived === undefined && sameDirectory(directory, session.location.directory)
  )
}

export function referenceRemoved(event: OpenCodeEvent, directory: string) {
  return (
    event.type === "session.deleted" ||
    event.type === "session.archived" ||
    (event.type === "session.moved" && !sameDirectory(directory, event.data.location.directory))
  )
}

// Each rendered ID subscribes to its own title. Streaming the same token again joins the original lookup.
export function createSessionReferenceLookup(runtime: SessionRuntime, directory: string) {
  const owner = new AbortController()
  const signal = AbortSignal.any([runtime.signal, owner.signal])
  const entries = new Map<string, Signal<Entry>>()
  onCleanup(() => owner.abort())
  onCleanup(
    sessionEvents.listen((event) => {
      if (!("sessionID" in event.data)) return
      const id = event.data.sessionID
      const entry = entries.get(id)
      if (!entry) return
      const [, setEntry] = entry
      if (referenceRemoved(event, directory)) setEntry({ status: "unavailable" })
      if (event.type === "session.renamed") {
        setEntry((current) => {
          if (current.status === "loading") return { ...current, rename: event.data.title }
          if (current.status === "ready" && current.title !== event.data.title)
            return { ...current, title: event.data.title }
          return current
        })
      }
    }),
  )

  function read(id: string) {
    const entry = createSignal<Entry>({ status: "loading" })
    entries.set(id, entry)
    const [, setEntry] = entry
    const settle = (session?: SessionInfo) => {
      if (signal.aborted) return
      setEntry((current) => {
        if (current.status !== "loading") return current
        if (!session || !referenceAvailable(session, id, directory)) return { status: "unavailable" }
        return {
          status: "ready",
          title: current.rename ?? session.title,
          parentID: session.parentID,
        }
      })
    }
    const known = runtime.data.session.get(id) ?? state.recentSessions.find((session) => session.id === id)
    if (known) settle(known)
    else
      void bounded((signal) => runtime.api.session.get({ sessionID: id }, { signal }), { signal }).then(settle, () =>
        settle(),
      )
    return entry
  }

  return {
    directory,
    signal,
    title(id: string) {
      if (signal.aborted) return
      const [getEntry] = entries.get(id) ?? untrack(() => read(id))
      const current = getEntry()
      return current.status === "ready" ? sessionLabel(current) : undefined
    },
    unavailable(id: string) {
      entries.get(id)?.[1]({ status: "unavailable" })
    },
  }
}
