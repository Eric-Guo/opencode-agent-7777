import type { SessionMessageUser } from "@opencode/client/promise"
import { forkMessageRows, matchingForkRows } from "@opencode/session-ui/message-picker"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import type { Accessor } from "solid-js"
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
    rows: (messages, attachment) =>
      forkMessageRows(
        messages.map((message) => ({ message, presentation: readPromptPresentation(message.metadata) })),
        attachment,
      ),
    match: matchingForkRows,
  })
}
