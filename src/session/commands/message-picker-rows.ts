import type { SessionMessageUser } from "@opencode/client/promise"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { jumpSearchFields, matchingJumpSnippet } from "./jump-to-message"

type PickerRow = { id: string; fields: readonly string[] }

export function messagePickerLabel(message: SessionMessageUser, displayText: unknown, attachment: string) {
  const text = typeof displayText === "string" ? displayText : message.text
  return text.trim() || message.files?.map((file) => file.name || attachment).join(", ") || message.id
}

export function messagePickerRows(messages: readonly SessionMessageUser[], attachment: string): PickerRow[] {
  return messages.toReversed().map((message) => {
    const presentation = readPromptPresentation(message.metadata)
    const label = messagePickerLabel(message, message.metadata?.displayText, attachment)
    return { id: message.id, fields: jumpSearchFields(label, message.files, presentation, attachment) }
  })
}

export function matchingPickerRows(rows: readonly PickerRow[], query: string) {
  const search = query.replace(/\s+/g, " ").trim().toLowerCase()
  return rows.flatMap(({ id, fields }) => {
    const label = matchingJumpSnippet(fields, search)
    return label === undefined ? [] : [{ id, label }]
  })
}
