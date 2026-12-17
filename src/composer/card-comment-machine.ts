type CardCommentEdit = {
  readonly status: "editing"
  readonly owner: unknown
  readonly key: string
  readonly original: string
  readonly value: string
}

export type CardCommentState = { readonly status: "closed" } | CardCommentEdit

export type CardCommentEvent =
  | { type: "opened"; owner: unknown; key: string; comment?: string }
  | { type: "changed"; key: string; value: string }
  | { type: "dismissed" | "closed"; key: string }
  | { type: "retired" }

export const CLOSED_CARD_COMMENT: CardCommentState = Object.freeze({ status: "closed" })

export function transitionCardComment(state: CardCommentState, event: CardCommentEvent): CardCommentState {
  if (event.type === "retired") return CLOSED_CARD_COMMENT
  if (event.type === "opened") {
    if (state.status === "editing" && (state.key === event.key || state.original !== state.value)) return state
    const original = event.comment ?? ""
    return { status: "editing", owner: event.owner, key: event.key, original, value: original }
  }

  if (state.status !== "editing" || state.key !== event.key) return state
  if (event.type === "changed") return { ...state, value: event.value }
  if (event.type === "dismissed" && state.original !== state.value) return state
  return CLOSED_CARD_COMMENT
}
