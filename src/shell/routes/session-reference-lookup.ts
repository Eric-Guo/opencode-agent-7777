import type { OpenCodeEvent, SessionInfo } from "@opencode/client/promise"
import { sameDirectory } from "@opencode/util/path"
import { createSignal, onCleanup, untrack, type Signal } from "solid-js"
import { bounded } from "@/runtime/server/operation"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { state } from "@/runtime/server/session-store-compact"
import { sessionEvents } from "@/runtime/server/sync-session-compact"
import { sessionLabel } from "@/session/title"
import { transitionSessionReferenceLookup, type SessionReferenceLookupState } from "./session-reference-lookup-machine"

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
export function createSessionReferenceLookup(
  runtime: Pick<SessionRuntime, "data" | "api" | "signal">,
  directory: string,
) {
  const owner = new AbortController()
  const signal = AbortSignal.any([runtime.signal, owner.signal])
  const entries = new Map<string, Signal<SessionReferenceLookupState>>()
  const dispatch = (id: string, event: Parameters<typeof transitionSessionReferenceLookup>[1]) =>
    entries.get(id)?.[1]((current) => transitionSessionReferenceLookup(current, event))
  onCleanup(() => owner.abort())
  onCleanup(
    sessionEvents.listen((event) => {
      if (!("sessionID" in event.data)) return
      const id = event.data.sessionID
      if (referenceRemoved(event, directory)) dispatch(id, { type: "unavailable" })
      if (event.type === "session.renamed") dispatch(id, { type: "renamed", title: event.data.title })
    }),
  )

  function read(id: string) {
    const entry = createSignal<SessionReferenceLookupState>({ status: "loading" })
    entries.set(id, entry)
    const settle = (session?: SessionInfo) => {
      if (signal.aborted) return
      if (session && referenceAvailable(session, id, directory)) dispatch(id, { type: "resolved", session })
      else dispatch(id, { type: "unavailable" })
    }
    const known = runtime.data.session.get(id) ?? state.recentSessions.find((session) => session.id === id)
    if (known) settle(known)
    else
      void bounded((signal) => runtime.api.session.get({ sessionID: id }, { signal }), { signal }).then(settle, () =>
        settle(),
      )
    return entry
  }

  function session(id: string) {
    if (signal.aborted) return
    const [getEntry] = entries.get(id) ?? untrack(() => read(id))
    const current = getEntry()
    return current.status === "ready" ? current : undefined
  }

  return {
    directory,
    signal,
    session,
    title(id: string) {
      const current = session(id)
      return current && sessionLabel(current)
    },
    unavailable(id: string) {
      dispatch(id, { type: "unavailable" })
    },
  }
}
