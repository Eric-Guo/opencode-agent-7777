type ReferenceSession = { title?: string; parentID?: string }

export type SessionReferenceLookupState =
  | { status: "loading"; rename?: string }
  | ({ status: "ready" } & ReferenceSession)
  | { status: "unavailable" }

type SessionReferenceLookupEvent =
  | { type: "resolved"; session: ReferenceSession }
  | { type: "renamed"; title: string }
  | { type: "unavailable" }

export function transitionSessionReferenceLookup(
  state: SessionReferenceLookupState,
  event: SessionReferenceLookupEvent,
): SessionReferenceLookupState {
  if (state.status === "unavailable") return state
  if (event.type === "unavailable") return { status: "unavailable" }
  if (event.type === "renamed") {
    if (state.status === "loading") return { ...state, rename: event.title }
    return state.title === event.title ? state : { ...state, title: event.title }
  }
  if (state.status !== "loading") return state
  return { status: "ready", title: state.rename ?? event.session.title, parentID: event.session.parentID }
}
