import type { RequestKey } from "./reply-machine"

export type RequestListState<T extends RequestKey> =
  | { readonly status: "idle"; readonly attempt: number }
  | { readonly status: "loading"; readonly attempt: number; readonly updates: readonly T[] }
export type RequestListEvent<T extends RequestKey> =
  | { readonly type: "started" }
  | { readonly type: "updated"; readonly request: T }
  | { readonly type: "finished"; readonly attempt: number }
export const createRequestListState = <T extends RequestKey>(): RequestListState<T> => ({ status: "idle", attempt: 0 })

export function transitionRequestList<T extends RequestKey>(
  state: RequestListState<T>,
  event: RequestListEvent<T>,
): RequestListState<T> {
  if (event.type === "started") return { status: "loading", attempt: state.attempt + 1, updates: [] }
  if (state.status !== "loading") return state
  if (event.type === "updated")
    return {
      ...state,
      updates: [
        event.request,
        ...state.updates.filter((item) => item.id !== event.request.id || item.sessionID !== event.request.sessionID),
      ],
    }
  return event.attempt === state.attempt ? { status: "idle", attempt: state.attempt } : state
}
