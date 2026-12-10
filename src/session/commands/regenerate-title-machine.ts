import type { ServerInfo } from "@/runtime/server/resolver-compact"

export type SessionTitleRegeneration = {
  readonly server: ServerInfo
  readonly sessionID: string
  readonly attempt: number
  readonly renameRevision: number
}

export type SessionTitleRegenerateState =
  | {
      readonly status: "active"
      readonly lastAttempt: number
      readonly entries: readonly SessionTitleRegeneration[]
    }
  | { readonly status: "disposed" }

export type SessionTitleRegenerateEvent =
  | { readonly type: "requested"; readonly server: ServerInfo; readonly sessionID: string }
  | { readonly type: "renamed" | "finished" | "retired"; readonly attempt: number }
  | { readonly type: "disposed" }

export type SessionTitleRegenerateEffect = {
  readonly type: "run" | "abort"
  readonly attempt: number
}

export function createSessionTitleRegenerateState(): SessionTitleRegenerateState {
  return { status: "active", lastAttempt: 0, entries: [] }
}

export function findSessionTitleRegeneration(
  state: SessionTitleRegenerateState,
  server: ServerInfo,
  sessionID: string,
): SessionTitleRegeneration | undefined {
  if (state.status === "disposed") return
  return state.entries.find((entry) => entry.server === server && entry.sessionID === sessionID)
}

export function transitionSessionTitleRegenerate(
  state: SessionTitleRegenerateState,
  event: SessionTitleRegenerateEvent,
): { state: SessionTitleRegenerateState; effects: SessionTitleRegenerateEffect[] } {
  const unchanged = { state, effects: [] }
  if (state.status === "disposed") return unchanged
  if (event.type === "disposed") {
    return {
      state: { status: "disposed" },
      effects: state.entries.map(({ attempt }) => ({ type: "abort", attempt })),
    }
  }
  if (event.type === "requested") {
    const { server, sessionID } = event
    if (findSessionTitleRegeneration(state, server, sessionID)) return unchanged
    const attempt = state.lastAttempt + 1
    return {
      state: {
        ...state,
        lastAttempt: attempt,
        entries: [...state.entries, { server, sessionID, attempt, renameRevision: 0 }],
      },
      effects: [{ type: "run", attempt }],
    }
  }

  const entry = state.entries.find(({ attempt }) => attempt === event.attempt)
  if (!entry) return unchanged
  if (event.type === "renamed") {
    return {
      state: {
        ...state,
        entries: state.entries.map((item) => (item === entry ? { ...item, renameRevision: item.renameRevision + 1 } : item)),
      },
      effects: [],
    }
  }
  return {
    state: { ...state, entries: state.entries.filter((item) => item !== entry) },
    effects: event.type === "retired" ? [{ type: "abort", attempt: event.attempt }] : [],
  }
}
