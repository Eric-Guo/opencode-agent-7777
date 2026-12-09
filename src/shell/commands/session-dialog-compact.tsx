import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { onCleanup, Show, type JSX } from "solid-js"
import type { ChatController } from "@/nexus/controller"
import { openScopedDialog } from "./scoped-dialog"

export function useSessionDialog(chat: ChatController) {
  const dialog = useDialog()
  const owner = new AbortController()
  onCleanup(() => owner.abort())

  return (input: {
    trigger: HTMLElement
    title: () => string
    bodyClass?: string
    render: (closeWithFocus: (focus: VoidFunction) => void) => JSX.Element
  }) => {
    const id = chat.s.id
    if (!id || !chat.s.hydrated) return
    const signal = AbortSignal.any([chat.selectionSignal(), owner.signal])
    const description = chat.s.snapshot.detail?.title
    let focus = () => input.trigger.focus({ preventScroll: true })
    void openScopedDialog(dialog, {
      signal,
      render: (layer) => (
        <Dialog
          size="x-large"
          fit
          onCloseAutoFocus={(event) => {
            if (signal.aborted || dialog.active) return
            event.preventDefault()
            focus()
          }}
        >
          <DialogHeader>
            <DialogTitleGroup title={input.title()} description={description || undefined} />
          </DialogHeader>
          <DialogBody class={input.bodyClass}>
            <Show when={chat.s.id === id && chat.s.hydrated && !signal.aborted}>
              {input.render((nextFocus) => {
                if (!layer.active() || signal.aborted) return
                focus = nextFocus
                layer.close()
              })}
            </Show>
          </DialogBody>
        </Dialog>
      ),
    })
  }
}
