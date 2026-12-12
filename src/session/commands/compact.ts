import { ClientError, type SessionMessageInfo } from "@opencode/client/promise"
import { createMemo, createSignal, onCleanup, untrack, type Accessor } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { OperationTimeoutError } from "@/runtime/server/operation"
import { currentRuntime, setState, state } from "@/runtime/server/session-store-compact"
import { selectDeliveredPrompts } from "@/session/session-domain"
import { createSessionCompactState, transitionSessionCompact, type SessionCompactEvent } from "./machine"

export type SessionCompactCommand = {
  unavailable: () => string | undefined
  run: () => void
}

export function createSessionCompactor(input: {
  visibleMessages: Accessor<readonly SessionMessageInfo[]>
  disabled: Accessor<boolean>
}): SessionCompactCommand {
  const language = useLanguage()
  const missingSession = () => language.t("session.compact.unavailable")
  const activation = createMemo(() => {
    const runtime = currentRuntime()
    if (!runtime) return
    const sessions = runtime.data.session
    const sessionID = runtime.id
    const [operation, setOperation] = createSignal(createSessionCompactState())
    const dispatch = (event: SessionCompactEvent) => setOperation((state) => transitionSessionCompact(state, event))
    onCleanup(() => dispatch({ type: "disposed" }))
    const current = () => runtime.alive() && currentRuntime() === runtime && state.session?.id === sessionID
    const pendingID = createMemo(() => sessions.pending.list(sessionID).find((item) => item.type === "compaction")?.id)
    const messages = () => sessions.message.list(sessionID) ?? []
    const running = createMemo(() => messages().some((item) => item.type === "compaction" && item.status === "running"))
    const hasDeliveredPrompt = createMemo(() => selectDeliveredPrompts(input.visibleMessages(), runtime).length > 0)
    const unavailable = () => {
      if (!current() || state.status !== "ready" || state.session?.parentID || state.recentSessionSwitchingID)
        return missingSession()
      if (state.session?.revert) return language.t("session.compact.reverted")
      if (input.disabled() || state.submitting || !hasDeliveredPrompt()) return missingSession()
      if (operation().status !== "idle" || pendingID() || running()) return language.t("session.compact.pending")
    }

    const run = async () => {
      if (unavailable()) return
      const start = dispatch({ type: "requested" })
      if (start.status !== "admitting") return
      const { attempt } = start
      const publishable = () => current() && !state.recentSessionSwitchingID && operation().status !== "disposed"
      let requestID: string | undefined
      const stop = runtime.events.listen(({ details: event }) => {
        // A coalesced admission can be acknowledged under an ID other than the one proposed.
        if (
          event.type === "session.inbox.enqueued" &&
          event.data.item.type === "compaction" &&
          event.data.sessionID === sessionID
        )
          dispatch({ type: "observed", attempt })
      })
      const confirmed = () => {
        const value = operation()
        return (
          ("observed" in value && value.observed) ||
          !!pendingID() ||
          messages().some((row) => row.type === "compaction" && row.id === requestID)
        )
      }
      try {
        if (!publishable()) return
        setState("error", "")
        // The shared store supplies the request ID and reconciles the optimistic inbox entry with SSE and HTTP.
        const request = sessions.compact({ sessionID })
        requestID = pendingID()
        await request
        if (publishable()) runtime.schedule()
      } catch (error) {
        if (!publishable() || confirmed()) return
        if (error instanceof OperationTimeoutError || error instanceof ClientError) {
          dispatch({ type: "uncertain", attempt })
          await runtime.refreshMessages().catch(() => {})
        }
        if (publishable() && !confirmed()) setState("error", language.t("session.compact.failed"))
      } finally {
        stop()
        dispatch({ type: "settled", attempt })
      }
    }

    return { unavailable, run }
  })

  return {
    unavailable: () => {
      const active = activation()
      return active ? active.unavailable() : missingSession()
    },
    run: () => void untrack(() => activation()?.run()),
  }
}
