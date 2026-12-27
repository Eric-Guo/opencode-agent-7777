import type { SessionMessageInfo } from "@opencode/client/promise"
import { forkMessageRows, matchingForkRows } from "@opencode/session-ui/message-picker"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { useDraftConfirmation } from "./draft-confirmation"
import { useMessagePicker } from "./message-picker"

export function useForkDialog(visibleMessages: () => readonly SessionMessageInfo[]) {
  return useMessagePicker(visibleMessages, {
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

export function useForkConfirmation() {
  const confirm = useDraftConfirmation()
  return (created: boolean, signal: AbortSignal) =>
    confirm(
      {
        title: "ui.message.forkMessage",
        description: created ? "session.fork.draftChanged" : "session.fork.confirm",
        action: created ? "session.fork.open" : "session.fork.replace",
      },
      signal,
    )
}
