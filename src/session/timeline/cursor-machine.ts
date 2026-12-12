export type TimelineCursor = { readonly status: "unselected" } | { readonly status: "selected"; readonly id: string }

export const EMPTY_TIMELINE_CURSOR: TimelineCursor = Object.freeze({ status: "unselected" })

export function transitionTimelineCursor(
  state: TimelineCursor,
  event: { type: "clear" } | { type: "jump.landed"; id: string },
): TimelineCursor {
  if (event.type === "clear") return EMPTY_TIMELINE_CURSOR
  return state.status === "selected" && state.id === event.id ? state : { status: "selected", id: event.id }
}

/** Step among delivered prompts, with one position after the last prompt for following the live transcript. */
export function moveTimelineCursor(
  state: TimelineCursor,
  prompts: readonly { id: string }[],
  direction: -1 | 1,
  promptInView: () => string | undefined,
) {
  if (prompts.length === 0) return
  const selected = state.status === "selected" ? prompts.findIndex((prompt) => prompt.id === state.id) : -1
  const visible = selected < 0 ? promptInView() : undefined
  const inView = visible === undefined ? -1 : prompts.findIndex((prompt) => prompt.id === visible)
  const current = selected >= 0 ? selected : inView >= 0 ? inView : prompts.length
  const next = current + direction
  if (next < 0 || next > prompts.length) return
  if (next === prompts.length) return { type: "resume" } as const
  return { type: "jump", id: prompts[next].id } as const
}
