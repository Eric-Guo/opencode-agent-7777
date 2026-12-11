import type { SessionMessageInfo } from "@opencode/client/promise"
import { forkMessageRows, matchingForkRows } from "@opencode/session-ui/message-picker"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { useLanguage } from "@/runtime/i18n/language"
import { openScopedDialog } from "@/shell/commands/scoped-dialog"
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
  const dialog = useDialog()
  const language = useLanguage()

  return (created: boolean, signal: AbortSignal) => {
    if (signal.aborted) return Promise.resolve(false)
    const answer = Promise.withResolvers<boolean>()
    const cancelFork = () => answer.resolve(false)
    void openScopedDialog(dialog, {
      signal,
      onAbort: cancelFork,
      onClose: cancelFork,
      render: (layer) => (
        <Dialog fit>
          <DialogHeader hideClose>
            <DialogTitleGroup
              title={language.t("ui.message.forkMessage")}
              description={language.t(created ? "session.fork.draftChanged" : "session.fork.confirm")}
            />
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              autofocus
              onClick={() => {
                cancelFork()
                layer.close()
              }}
            >
              {language.t("ui.common.cancel")}
            </Button>
            <Button
              variant="contrast"
              onClick={() => {
                if (!layer.active()) return
                answer.resolve(true)
                layer.close()
              }}
            >
              {language.t(created ? "session.fork.open" : "session.fork.replace")}
            </Button>
          </DialogFooter>
        </Dialog>
      ),
    }).catch(answer.reject)
    return answer.promise
  }
}
