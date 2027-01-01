import type { SessionMessageInfo } from "@opencode/client/promise"
import { jumpMessageRows, matchingJumpRows } from "@opencode/session-ui/message-picker"
import { useMessagePicker } from "./message-picker"

export function useJumpToMessageDialog(visibleMessages: () => readonly SessionMessageInfo[]) {
  return useMessagePicker(visibleMessages, {
    title: "dialog.jump.title",
    empty: "dialog.jump.empty",
    noMatches: "dialog.jump.noMatches",
    rows: jumpMessageRows,
    match: matchingJumpRows,
  })
}
