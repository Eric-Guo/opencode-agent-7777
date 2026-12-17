import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { useLanguage } from "@/runtime/i18n/language"
import { downloadFile } from "@/runtime/platform/download"
import { currentRuntime } from "@/runtime/server/session-store-compact"
import { openScopedDialog } from "@/shell/commands/scoped-dialog"

export function MinutesPreview(props: { name: string; html: string }) {
  const language = useLanguage()
  const dialog = useDialog()
  const preview = () => {
    const runtime = currentRuntime()
    if (!runtime?.alive()) return
    const name = props.name
    const html = props.html
    // Minutes are static documents. Block network loads as well as script execution in the preview.
    const policy = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`
    void openScopedDialog(dialog, {
      signal: runtime.signal,
      render: () => (
        <Dialog containerClass="!h-[min(88vh,1000px)] !w-[min(calc(100vw_-_16px),1000px)]">
          <DialogHeader>
            <DialogTitleGroup title={language.t("meeting.preview")} description={name} />
            <Button
              icon="download"
              size="small"
              onClick={() => downloadFile(name, new Blob([html], { type: "text/html" }))}
            >
              {language.t("meeting.download")}
            </Button>
          </DialogHeader>
          <DialogBody>
            <iframe title={name} class="min-h-0 w-full flex-1 border-0" sandbox="" srcdoc={policy + html} />
          </DialogBody>
        </Dialog>
      ),
    })
  }

  return (
    <Button icon="outline-eye" size="small" onClick={preview}>
      {language.t("meeting.preview")}
    </Button>
  )
}
