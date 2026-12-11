export type SessionReferenceLookupState =
  | { status: "loading"; rename?: string }
  | { status: "ready"; title: string }
  | { status: "unavailable" }

type SessionReferenceLookupEvent = { type: "resolved" | "renamed"; title: string } | { type: "unavailable" }

export function transitionSessionReferenceLookup(
  state: SessionReferenceLookupState,
  event: SessionReferenceLookupEvent,
): SessionReferenceLookupState {
  if (state.status === "unavailable") return state
  if (event.type === "unavailable") return { status: "unavailable" }
  if (event.type === "renamed") {
    if (state.status === "loading") return { status: "loading", rename: event.title }
    return state.title === event.title ? state : { status: "ready", title: event.title }
  }
  if (state.status !== "loading") return state
  return { status: "ready", title: state.rename ?? event.title }
}
