import type { CreateDataInput, Data } from "@opencode/client/solid"
import type {
  OpenCodeClient,
  OpenCodeEvent,
  SessionInboxInfo,
  SessionInfo,
  SessionMessageInfo,
  SessionMessageUser,
  SessionStatus,
} from "@opencode/client/promise"
import { createComputed, createMemo, createRoot, createSignal, onCleanup, untrack } from "solid-js"
import { bounded } from "./operation"
import { createRefreshState, transitionRefresh, refreshLoading, type RefreshEvent } from "./refresh-machine"
import { FETCH_MESSAGE_LIMIT, HISTORY_DIALOG_LIMIT } from "@/constants/session"
import { projectTimelineHistory } from "@/session/timeline/controller-projection"
import { createRequestAncestry } from "@/session/requests/request-ancestry"
import { createSessionData, type SessionDataView } from "./data"

export type SessionView = SessionDataView & { messagesLoading: boolean }

/** One activation owns its data, subscriptions, optimistic presentation and pending reads. */
export type SessionRuntime = {
  api: OpenCodeClient
  data: Data
  events: CreateDataInput["event"]
  shells: ReturnType<typeof createSessionData>["mutations"]["shells"]
  requestAncestry: ReturnType<typeof createRequestAncestry>
  id: string
  signal: AbortSignal
  statusRevision: () => number
  dispose: () => void
  publish: () => void
  view: () => SessionView
  alive: () => boolean
  pendingRevision: () => number
  pendingStatus: ReturnType<typeof createSessionData>["mutations"]["pendingStatus"]
  refreshStatus: (onFailure: "idle" | "preserve") => Promise<void>
  refreshMessages: (limit?: number) => Promise<void>
  schedule: (delay?: number) => void
  setSession: (info: SessionInfo) => void
  setStatus: (status: SessionStatus) => void
  admitted: (messageID: string) => boolean
  deliveredPrompt: (messageID: string) => SessionMessageUser | undefined
  echo: (message: SessionMessageInfo) => void
  dropEcho: (messageID: string) => void
  updatePending: (update: (items: SessionInboxInfo[]) => SessionInboxInfo[]) => void
  apply: (event: OpenCodeEvent) => boolean
}

export function createSessionRuntime(input: {
  client: OpenCodeClient
  session: SessionInfo
  changed?: (view: SessionView) => void
  historyError?: (failure?: { error: unknown; retry: () => void }) => void
  error: (error: unknown) => void
}): SessionRuntime {
  return createRoot((dispose) => {
    const id = input.session.id
    const abort = new AbortController()
    let refreshTimer: ReturnType<typeof setTimeout> | undefined
    const [machine, setMachine] = createSignal(createRefreshState())
    let waiter: ReturnType<typeof Promise.withResolvers<void>> | undefined
    const loading = createMemo(() => refreshLoading(machine()))
    const sessionData = createSessionData({
      client: input.client,
      session: input.session,
      signal: abort.signal,
      initialMessageLimit: () => {
        const value = machine()
        return value.status === "loading" ? value.limit : FETCH_MESSAGE_LIMIT
      },
      refresh: () => schedule(),
      error: input.error,
    })
    const data = sessionData.data
    const needsOlderDialogs = () => {
      if (!data.session.message.more(id)) return false
      const revertMessageID = data.session.get(id)?.revert?.messageID
      return projectTimelineHistory(sessionData.messages(), revertMessageID).dialogCount < HISTORY_DIALOG_LIMIT
    }
    const view = (): SessionView => ({ ...sessionData.view(), messagesLoading: loading() })
    const publish = () => {
      const value = view()
      untrack(() => input.changed?.(value))
    }
    if (input.changed) createComputed(publish)
    const dispatch = (event: RefreshEvent) => {
      const previous = untrack(machine)
      const next = transitionRefresh(previous, event)
      if (next === previous) return
      setMachine(next)
      clearTimeout(refreshTimer)
      if (next.status === "scheduled") {
        refreshTimer = setTimeout(() => dispatch({ type: "refresh", limit: FETCH_MESSAGE_LIMIT }), next.delay)
      }
      if (next.status === "loading" && (previous.status !== "loading" || previous.attempt !== next.attempt)) {
        input.historyError?.()
        data.session.pending.invalidate(id)
        void bounded(
          async (signal) => {
            const started = sessionData.revision()
            const pages = AbortSignal.any([signal, sessionData.historyPageSignal()])
            await Promise.all([data.session.pending.sync(id), data.session.message.sync(id)])
            signal.throwIfAborted()
            sessionData.acknowledgePending(started)
            while (!pages.aborted && needsOlderDialogs()) {
              await data.session.message.loadMore(id, { signal: pages })
              signal.throwIfAborted()
            }
          },
          { signal: abort.signal },
        ).then(
          () => dispatch({ type: "succeeded", attempt: next.attempt }),
          (error) => dispatch({ type: "failed", attempt: next.attempt, error }),
        )
      }
      if (next.status === "failed") {
        input.historyError?.({ error: next.error, retry: () => void refreshMessages().catch(() => {}) })
        waiter?.reject(next.error)
        waiter = undefined
      } else if (next.status === "idle" || next.status === "disposed") {
        waiter?.resolve()
        waiter = undefined
      }
    }
    const refreshMessages = (limit = FETCH_MESSAGE_LIMIT): Promise<void> => {
      if (machine().status === "disposed") return Promise.resolve()
      data.session.message.invalidate(id)
      waiter ??= Promise.withResolvers<void>()
      const promise = waiter.promise
      dispatch({ type: "refresh", limit })
      return promise
    }
    const scheduleHydration = (delay = 120) => dispatch({ type: "schedule", delay })
    const schedule = (delay?: number) => {
      data.session.message.invalidate(id)
      scheduleHydration(delay)
    }
    onCleanup(() => {
      dispatch({ type: "disposed" })
      abort.abort()
      input.historyError?.()
    })
    return {
      ...sessionData.mutations,
      api: input.client,
      requestAncestry: createRequestAncestry(id, input.client.session.get, abort.signal),
      data,
      events: sessionData.events,
      id,
      signal: abort.signal,
      dispose,
      publish,
      view,
      alive: () => !abort.signal.aborted,
      async refreshStatus(onFailure) {
        const revision = sessionData.mutations.statusRevision()
        const active = await bounded((signal) => input.client.session.active({ signal }), { signal: abort.signal }).catch(
          () => undefined,
        )
        if (abort.signal.aborted || revision !== sessionData.mutations.statusRevision() || !data.session.get(id)) return
        if (active === undefined && onFailure === "preserve") return
        sessionData.mutations.setStatus({ type: active && Object.hasOwn(active, id) ? "busy" : "idle" })
      },
      refreshMessages,
      schedule,
      apply(event) {
        if (!sessionData.mutations.apply(event)) return false
        if (event.type === "session.revert.staged" && !loading() && needsOlderDialogs()) schedule()
        if (event.type === "session.revert.committed" && (loading() || needsOlderDialogs())) scheduleHydration()
        return true
      },
    }
  })
}
