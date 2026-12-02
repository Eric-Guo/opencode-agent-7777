import type { SessionMessageUser } from "@opencode/client/promise"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { jumpSearchFields, matchingJumpSnippet } from "./jump-to-message"

type PickerRow = { id: string; fields: readonly string[] }

export function messagePickerRows(messages: readonly SessionMessageUser[], attachment: string): PickerRow[] {
  return messages.toReversed().map((message) => {
    const presentation = readPromptPresentation(message.metadata)
    const displayText = message.metadata?.displayText
    const text = typeof displayText === "string" ? displayText : message.text
    const label = text.trim() || message.files?.map((file) => file.name || attachment).join(", ") || message.id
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
