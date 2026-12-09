import type { useDialog } from "@opencode/ui/context/dialog"
import { uuid } from "@opencode/util/uuid"
import type { JSX } from "solid-js"

export type ScopedDialogControls = {
  close: VoidFunction
  dismiss: VoidFunction
  active: () => boolean
}

export function openScopedDialog(
  dialog: ReturnType<typeof useDialog>,
  input: {
    signal: AbortSignal
    mode?: "show" | "push"
    render: (layer: ScopedDialogControls) => JSX.Element
    onAbort?: VoidFunction
    onClose?: VoidFunction
  },
) {
  const id = uuid()
  const layer = {
    close: () => dialog.close(id),
    dismiss: () => dialog.dismiss(id),
    active: () => dialog.active?.id === id,
  }
  const abort = () => {
    input.onAbort?.()
    layer.close()
  }
  const release = () => input.signal.removeEventListener("abort", abort)
  const closed = () => {
    release()
    input.onClose?.()
  }
  // The public signal guards deferred opens. The listener also retires a mounted layer.
  input.signal.addEventListener("abort", abort, { once: true })
  const open = input.mode === "push" ? dialog.push : dialog.show
  return open(() => input.render(layer), closed, id, input.signal).catch((error: unknown) => {
    release()
    throw error
  })
}
