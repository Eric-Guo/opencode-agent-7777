import type { SessionMessageUser } from "@opencode/client/promise"

export type MessagePickerRow = { id: string; label: string }

export function messagePickerLabel(message: SessionMessageUser, displayText: unknown, attachment: string) {
  const text = typeof displayText === "string" ? displayText : message.text
  return text.trim() || message.files?.map((file) => file.name || attachment).join(", ") || message.id
}
