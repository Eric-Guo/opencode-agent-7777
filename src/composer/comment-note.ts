import type { PromptComment } from "@opencode/session-ui/presentation"
import { Option, Schema } from "effect"
import { PromptCard } from "./schema"
import type { ContextItem, FileSelection } from "./types"

export function createCommentMetadata(input: PromptComment) {
  return {
    opencodeComment: {
      path: input.path,
      selection: input.selection,
      comment: input.comment,
      preview: input.preview,
      origin: input.origin,
    },
  }
}

export function formatCommentNote(input: { path: string; selection?: FileSelection; comment: string }) {
  const start = input.selection ? Math.min(input.selection.startLine, input.selection.endLine) : undefined
  const end = input.selection ? Math.max(input.selection.startLine, input.selection.endLine) : undefined
  const range =
    start === undefined || end === undefined
      ? "this file"
      : start === end
        ? `line ${start}`
        : `lines ${start} through ${end}`
  return `The user made the following comment regarding ${range} of ${input.path}: ${input.comment}`
}

const decodeCard = Schema.decodeUnknownOption(PromptCard)

// Decoding builds independent snapshots, strips editor keys and preserves collection order.
export function readCards(items: unknown): PromptCard[] {
  if (!Array.isArray(items)) return []
  return items.flatMap((item) =>
    Option.toArray(decodeCard(item && typeof item === "object" && !item.type ? { ...item, type: "file" } : item)),
  )
}

export function hasComment(item: ContextItem) {
  return item.type === "quote" ? !!item.text.trim() : !!item.comment?.trim()
}

export function textWithCards(text: string, cards: readonly PromptCard[]) {
  // Keep the editable text first so transport mention offsets are relative to the same text.
  const quote = (value: string) =>
    value
      .split("\n")
      .map((line) => (line ? `> ${line}` : ">"))
      .join("\n")
  return [
    text,
    ...cards.map((card) => {
      if (card.type === "quote") return [card.source?.label, quote(card.text), card.comment].filter(Boolean).join("\n")
      const side =
        card.side && (card.endSide && card.side !== card.endSide ? `${card.side} to ${card.endSide}` : card.side)
      return [formatCommentNote(card), side && `Diff side: ${side}`, card.preview && quote(card.preview)]
        .filter(Boolean)
        .join("\n")
    }),
  ]
    .filter(Boolean)
    .join("\n\n")
}
