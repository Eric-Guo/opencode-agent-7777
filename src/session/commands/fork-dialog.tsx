import type { SessionMessageUser } from "@opencode/client/promise"
import type { Accessor } from "solid-js"
import { forkMessageRows, matchingForkRows } from "./fork-message-rows"
import { useMessagePicker } from "./message-picker"

export function useForkDialog(
  owner: Accessor<unknown>,
  messages: Accessor<readonly SessionMessageUser[]>,
  onSelect: (id: string) => void,
) {
  return useMessagePicker(owner, messages, onSelect, {
    title: "command.session.fork",
    empty: "dialog.fork.empty",
    noMatches: "dialog.fork.search.empty",
    rows: forkMessageRows,
    match: matchingForkRows,
  })
}
