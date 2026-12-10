import type { ConversationTarget } from "@/nexus/chat"

type Attempt = ConversationTarget & { readonly attempt: number }

type State =
  | { readonly status: "active"; readonly lastAttempt: number; readonly entries: readonly Attempt[] }
  | { readonly status: "disposed" }

export type SessionTitleRegenerateEvent =
  | { type: "requested"; target: ConversationTarget }
  | { type: "finished" | "retired"; attempt: number }
  | { type: "scopeChanged"; scope: string | undefined }
  | { type: "disposed" }

export function createSessionTitleRegenerateState(): State {
  return { status: "active", lastAttempt: 0, entries: [] }
}

export function findSessionTitleRegeneration(state: State, { scope, id }: ConversationTarget) {
  if (state.status === "active") return state.entries.find((entry) => entry.scope === scope && entry.id === id)
}

export function transitionSessionTitleRegenerate(state: State, event: SessionTitleRegenerateEvent): State {
  if (state.status === "disposed") return state
  if (event.type === "disposed") return { status: "disposed" }
  if (event.type === "requested") {
    if (findSessionTitleRegeneration(state, event.target)) return state
    const attempt = state.lastAttempt + 1
    return { ...state, lastAttempt: attempt, entries: [...state.entries, { ...event.target, attempt }] }
  }
  const entries = state.entries.filter((entry) =>
    event.type === "scopeChanged" ? entry.scope === event.scope : entry.attempt !== event.attempt,
  )
  return entries.length === state.entries.length ? state : { ...state, entries }
}
