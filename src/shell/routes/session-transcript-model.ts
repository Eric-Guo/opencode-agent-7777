import type { SessionInfo } from "@opencode/client/promise"
import { createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { isSessionNotFoundError } from "@/runtime/server/errors"
import { bounded } from "@/runtime/server/operation"
import { createSessionRuntime, type SessionRuntime } from "@/runtime/server/runtime"
import { sessionEvents } from "@/runtime/server/sync-session-compact"
import { readableError } from "@/shell/errors/readable"
import { referenceAvailable, referenceRemoved, type createSessionReferenceLookup } from "./session-reference-lookup"

export type SessionTranscriptTarget = {
  api: SessionRuntime["api"]
  parentID?: string
  sessionID: string
  kind: "child" | "reference"
  lookup: ReturnType<typeof createSessionReferenceLookup>
  signal: AbortSignal
}

export function createSessionTranscriptLookup(target: SessionTranscriptTarget) {
  const [missing, setMissing] = createSignal(false)
  const unavailable = () => {
    setMissing(true)
    if (target.kind === "reference") target.lookup.unavailable(target.sessionID)
  }
  const [result, { refetch }] = createResource(async () => {
    try {
      const session = await bounded((signal) => target.api.session.get({ sessionID: target.sessionID }, { signal }), {
        signal: target.signal,
      })
      if (target.signal.aborted) return {}
      if (
        target.kind === "reference"
          ? referenceAvailable(session, target.sessionID, target.lookup.directory)
          : session?.id === target.sessionID && !!target.parentID && session.parentID === target.parentID
      )
        return { session }
    } catch (error) {
      if (!isSessionNotFoundError(error, target.sessionID)) return { error: readableError(error) }
    }
    if (!target.signal.aborted) unavailable()
    return {}
  })
  // Deletion also wins over an earlier metadata read that is still in flight.
  onCleanup(
    sessionEvents.listen((event) => {
      if (!("sessionID" in event.data) || event.data.sessionID !== target.sessionID) return
      if (
        event.type === "session.deleted" ||
        (target.kind === "reference" && referenceRemoved(event, target.lookup.directory))
      )
        unavailable()
    }),
  )
  return { result, refetch, missing, unavailable }
}

export function createSessionTranscriptReader(
  target: SessionTranscriptTarget & {
    session: SessionInfo
    unavailable: () => void
  },
) {
  const [error, setError] = createSignal("")
  const failed = (cause: unknown) => {
    if (target.signal.aborted) return
    if (isSessionNotFoundError(cause, target.sessionID)) target.unavailable()
    else setError(readableError(cause))
  }
  const runtime = createSessionRuntime({
    client: target.api,
    session: target.session,
    error: failed,
    historyError: (failure) => (failure ? failed(failure.error) : setError("")),
  })
  const dispose = () => runtime.dispose()
  target.signal.addEventListener("abort", dispose, { once: true })
  onCleanup(() => {
    target.signal.removeEventListener("abort", dispose)
    dispose()
  })
  const refresh = () => {
    void runtime.refreshMessages().catch(() => {})
    void runtime.refreshStatus("preserve")
  }
  onCleanup(
    sessionEvents.listen((event) => {
      if (!runtime.alive()) return
      if (event.type === "server.connected") {
        runtime.shells()?.refresh()
        runtime.data.session.invalidate(runtime.id)
        void runtime.data.session.sync(runtime.id).then(() => {
          if (!runtime.alive()) return
          if (
            target.kind === "reference" &&
            !referenceAvailable(runtime.data.session.get(runtime.id), runtime.id, target.lookup.directory)
          )
            return target.unavailable()
          refresh()
        }, failed)
        return
      }
      if (event.type.startsWith("shell.") || ("sessionID" in event.data && event.data.sessionID === runtime.id))
        runtime.apply(event)
    }),
  )
  refresh()
  return { runtime, view: createMemo(runtime.view), error, refresh }
}
