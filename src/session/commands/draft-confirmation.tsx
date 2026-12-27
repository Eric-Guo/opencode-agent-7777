import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { useLanguage, type TranslationKey } from "@/runtime/i18n/language"
import { openScopedDialog } from "@/shell/commands/scoped-dialog"

export function useDraftConfirmation() {
  const dialog = useDialog()
  const language = useLanguage()

  return (
    labels: { title: TranslationKey; description: TranslationKey; action: TranslationKey },
    signal: AbortSignal,
  ) => {
    if (signal.aborted) return Promise.resolve(false)
    const answer = Promise.withResolvers<boolean>()
    const cancel = () => answer.resolve(false)
    void openScopedDialog(dialog, {
      signal,
      onAbort: cancel,
      onClose: cancel,
      render: (layer) => (
        <Dialog fit>
          <DialogHeader hideClose>
            <DialogTitleGroup title={language.t(labels.title)} description={language.t(labels.description)} />
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              autofocus
              onClick={() => {
                cancel()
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
              {language.t(labels.action)}
            </Button>
          </DialogFooter>
        </Dialog>
      ),
    }).catch(answer.reject)
    return answer.promise
  }
}
