import type { TimelineSearchHit } from "./search-ranges"

export type TimelineSearchState =
  | { readonly status: "closed" }
  | {
      readonly status: "open"
      readonly value: string
      readonly hits: readonly TimelineSearchHit[]
      readonly index: number
    }

export type TimelineSearchEvent =
  | { type: "open" | "close" }
  | { type: "query"; value: string; hits: readonly TimelineSearchHit[] }
  | { type: "sync"; hits: readonly TimelineSearchHit[] }
  | { type: "move"; delta: -1 | 1 }

export const CLOSED_SEARCH: TimelineSearchState = Object.freeze({ status: "closed" })

export function transitionTimelineSearch(state: TimelineSearchState, event: TimelineSearchEvent): TimelineSearchState {
  if (event.type === "close") return CLOSED_SEARCH
  if (state.status === "closed")
    return event.type === "open" ? { status: "open", value: "", hits: [], index: 0 } : state
  if (event.type === "query") return { status: "open", value: event.value, hits: event.hits, index: 0 }
  if (event.type === "move") {
    const size = state.hits.length
    return size ? { ...state, index: (state.index + event.delta + size) % size } : state
  }
  if (event.type === "sync") {
    // Streaming Markdown may replace every Range, or a turn may leave the nine-dialog window.
    const active = state.hits[state.index]
    const index = active
      ? event.hits.findIndex((hit) => hit.partID === active.partID && hit.occurrence === active.occurrence)
      : 0
    return { ...state, hits: event.hits, index: Math.max(index, 0) }
  }
  return state
}
