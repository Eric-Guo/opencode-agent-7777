import type { SessionMessageUser } from "@opencode/client/promise"
import { jumpMessageRows, matchingJumpRows } from "@opencode/session-ui/message-picker"
import type { Accessor } from "solid-js"
import { useMessagePicker } from "./message-picker"

export function useJumpToMessageDialog(
  owner: Accessor<unknown>,
  messages: Accessor<readonly SessionMessageUser[]>,
  onSelect: (id: string) => void,
) {
  return useMessagePicker(owner, messages, onSelect, {
    title: "dialog.jump.title",
    empty: "dialog.jump.empty",
    noMatches: "dialog.jump.noMatches",
    rows: jumpMessageRows,
    match: matchingJumpRows,
  })
}
