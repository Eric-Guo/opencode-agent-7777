export type SessionCompactState =
  | { readonly status: "idle" | "disposed"; readonly attempt: number }
  | { readonly status: "admitting" | "reconciling"; readonly attempt: number; readonly observed: boolean }

export type SessionCompactEvent =
  | { readonly type: "requested" | "disposed" }
  | { readonly type: "observed" | "uncertain" | "settled"; readonly attempt: number }

export function createSessionCompactState(): SessionCompactState {
  return { status: "idle", attempt: 0 }
}

export function transitionSessionCompact(state: SessionCompactState, event: SessionCompactEvent): SessionCompactState {
  if (state.status === "disposed") return state
  if (event.type === "disposed") return { status: "disposed", attempt: state.attempt }
  if (event.type === "requested")
    return state.status === "idle" ? { status: "admitting", attempt: state.attempt + 1, observed: false } : state
  if (!("observed" in state) || !("attempt" in event) || state.attempt !== event.attempt) return state
  if (event.type === "settled") return { status: "idle", attempt: state.attempt }
  if (event.type === "observed") return state.observed ? state : { ...state, observed: true }
  return state.status === "admitting" && !state.observed ? { ...state, status: "reconciling" } : state
}
