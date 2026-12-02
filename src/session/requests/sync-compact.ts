import type { OpenCodeClient, PermissionRequest } from "@opencode/client/promise"
import type { FormWithLocation } from "@opencode/client/solid"
import {
  currentDirectory,
  currentRuntime,
  isCurrentDirectory,
  setState,
  state,
} from "@/runtime/server/session-store-compact"
import { captureSessionOwnership } from "@/session/session-ownership"
import { readableError } from "@/shell/errors/readable"
import { bounded } from "@/runtime/server/operation"
import {
  createRequestListState,
  transitionRequestList,
  type RequestListEvent,
  type RequestListState,
} from "./list-machine"
import {
  createReplyState,
  transitionReply,
  requestSettled,
  respondingRequest,
  type RequestKey,
  type ReplyEvent,
} from "./reply-machine"

type Requests = { permission: PermissionRequest; form: FormWithLocation }
type Kind = keyof Requests
type ActiveSession = NonNullable<ReturnType<typeof captureSessionOwnership>>
type Owner = ActiveSession["runtime"]
const replies = new WeakMap<Owner, Record<Kind, ReturnType<typeof createReplyState>>>()

export function requestSessions() {
  const runtime = currentRuntime()
  if (!runtime || !state.session || runtime.id !== state.session.id) return []
  return [state.session, ...state.recentSessions, ...runtime.requestAncestry.records()]
}

export function createDirectoryRequestList<K extends Kind>(
  kind: K,
  read: (client: OpenCodeClient, directory: string, signal: AbortSignal) => Promise<Requests[K][]>,
) {
  type Request = Requests[K]
  const lists = new WeakMap<Owner, RequestListState<Request>>()
  function update(owner: Owner, event: RequestListEvent<Request>) {
    const next = transitionRequestList(lists.get(owner) ?? createRequestListState<Request>(), event)
    lists.set(owner, next)
    return next
  }

  return {
    // Events can reach the dock before activation. Only active list reads need to remember them.
    accept(request: Request) {
      const active = captureSessionOwnership()
      if (!active) return true
      if (requestSettled(machines(active.runtime)[kind], request)) return false
      if (lists.get(active.runtime)?.status === "loading") update(active.runtime, { type: "updated", request })
      return true
    },
    async refresh(publish: (groups: Record<string, Request[]>, active: ActiveSession) => void) {
      const active = captureSessionOwnership()
      const directory = currentDirectory()
      if (!active || directory === undefined) return
      const owner = active.runtime
      const { attempt } = update(owner, { type: "started" })
      const current = () => active.current() && isCurrentDirectory(directory) && lists.get(owner)?.attempt === attempt
      try {
        const rows = await bounded((signal) => read(active.client, directory, signal), { signal: owner.signal })
        const snapshot = lists.get(owner)
        if (!current() || snapshot?.status !== "loading") return
        const events = snapshot.updates
        const merged = [
          ...events,
          ...rows.filter((row) => !events.some((event) => event.sessionID === row.sessionID && event.id === row.id)),
        ]
        const replyState = machines(owner)[kind]
        publish(groupSessionRequests(merged.filter((row) => !requestSettled(replyState, row))), active)
      } catch (error) {
        if (current()) throw error
      } finally {
        update(owner, { type: "finished", attempt })
      }
    },
  }
}

function machines(owner: Owner) {
  let value = replies.get(owner)
  if (!value) {
    value = { permission: createReplyState(), form: createReplyState() }
    replies.set(owner, value)
  }
  return value
}
function dispatch(owner: Owner, kind: Kind, event: ReplyEvent) {
  const value = machines(owner)
  value[kind] = transitionReply(value[kind], event)
  setState(kind === "permission" ? "permissionResponding" : "questionResponding", respondingRequest(value[kind]))
  return value[kind]
}
export function settleRequest(kind: Kind, request: RequestKey) {
  const active = captureSessionOwnership()
  if (active) dispatch(active.runtime, kind, { type: "resolved", request })
}
function groupSessionRequests<T extends { sessionID: string }>(requests: T[]) {
  return requests.reduce<Record<string, T[]>>((result, request) => {
    ;(result[request.sessionID] ??= []).push(request)
    return result
  }, {})
}

export function respondToRequest(
  kind: Kind,
  request: RequestKey,
  send: (client: OpenCodeClient, signal: AbortSignal) => Promise<void>,
) {
  const active = captureSessionOwnership()
  if (!active) return
  const previous = machines(active.runtime)[kind]
  const next = dispatch(active.runtime, kind, { type: "send", request })
  if (next === previous) return
  const attempt = next.attempt
  setState("error", "")
  void bounded((signal) => send(active.client, signal), {
    signal: active.runtime.signal,
    timeoutMs: kind === "permission" ? 15_000 : 30_000,
  })
    .then(() => {
      if (
        !active.current() ||
        machines(active.runtime)[kind].reply.status !== "responding" ||
        machines(active.runtime)[kind].attempt !== attempt
      )
        return
      dispatch(active.runtime, kind, { type: "succeeded", attempt })
      if (kind === "permission")
        setState("permission", request.sessionID, (items = []) => items.filter((item) => item.id !== request.id))
      else setState("form", request.sessionID, (items = []) => items.filter((item) => item.id !== request.id))
      active.runtime.schedule(120)
    })
    .catch((error) => {
      if (!active.current()) return
      const previous = machines(active.runtime)[kind]
      const next = dispatch(active.runtime, kind, { type: "failed", attempt })
      if (next !== previous) {
        setState("error", readableError(error))
        active.runtime.schedule(0)
      }
    })
}
