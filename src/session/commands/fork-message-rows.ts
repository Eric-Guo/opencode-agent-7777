import type { SessionMessageUser } from "@opencode/client/promise"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { messagePickerLabel, type MessagePickerRow } from "./message-picker-rows"

export function forkMessageRows(messages: readonly SessionMessageUser[], attachment: string): MessagePickerRow[] {
  return messages.toReversed().map((message) => {
    const presentation = readPromptPresentation(message.metadata)
    return { id: message.id, label: messagePickerLabel(message, presentation?.displayText, attachment) }
  })
}

export function matchingForkRows(rows: readonly MessagePickerRow[], query: string) {
  const search = query.trim().toLowerCase()
  return rows.filter(({ label }) => label.toLowerCase().includes(search))
}
