import type { QuotePosition } from "@/composer/quote-position"
import { sameRange, type AnswerSelection } from "./quote-text"

export type QuoteState =
  | { status: "idle" }
  | { status: "selected"; quote: AnswerSelection; position?: QuotePosition }
  | { status: "dismissed"; quote: AnswerSelection }

export type QuoteEvent =
  | { type: "measured"; quote: AnswerSelection; position: QuotePosition | undefined }
  | { type: "dismiss" }
  | { type: "clear" }

export const IDLE_QUOTE = Object.freeze({ status: "idle" } as const)

export function transitionQuote(state: QuoteState, event: QuoteEvent): QuoteState {
  if (event.type === "clear") return IDLE_QUOTE
  if (event.type === "dismiss") return state.status === "selected" ? { status: "dismissed", quote: state.quote } : state

  if (
    state.status !== "idle" &&
    state.quote.text === event.quote.text &&
    sameRange(state.quote.source, event.quote.source)
  ) {
    if (state.status === "dismissed") return state
    if (state.position?.left === event.position?.left && state.position?.top === event.position?.top) return state
  }
  return { status: "selected", quote: event.quote, position: event.position }
}
