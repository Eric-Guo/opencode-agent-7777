import type { SessionMessageUser } from "@opencode/client/promise"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { jumpSearchFields, matchingJumpSnippet } from "./jump-to-message"

export type MessagePickerAction = "jump" | "fork"
type PickerRow = { id: string; label: string; fields?: readonly string[] }

export function messagePickerRows(
  action: MessagePickerAction,
  messages: readonly SessionMessageUser[],
  attachment: string,
) {
  return messages.toReversed().map((message): PickerRow => {
    const presentation = readPromptPresentation(message.metadata)
    // Jump honors an explicit display text even when the rest of the card metadata is incomplete.
    const displayText = action === "jump" ? message.metadata?.displayText : presentation?.displayText
    const text = typeof displayText === "string" ? displayText : message.text
    const label = text.trim() || message.files?.map((file) => file.name || attachment).join(", ") || message.id
    const fields = action === "jump" ? jumpSearchFields(label, message.files, presentation, attachment) : undefined
    return { id: message.id, label, fields }
  })
}

export function matchingPickerRows(rows: readonly PickerRow[], query: string) {
  const literal = query.trim().toLowerCase()
  const normalized = literal.replace(/\s+/g, " ")
  return rows.flatMap(({ id, label, fields }) => {
    if (!fields) return label.toLowerCase().includes(literal) ? [{ id, label }] : []
    const snippet = matchingJumpSnippet(fields, normalized)
    return snippet === undefined ? [] : [{ id, label: snippet }]
  })
}
