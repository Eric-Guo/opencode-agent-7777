import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { abort } from "@opencode/util/abort"
import { ErrorBoundary, Suspense, onCleanup, type JSX } from "solid-js"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { currentRuntime } from "@/runtime/server/session-store-compact"
import { openScopedDialog } from "./scoped-dialog"

type SessionDialogBody = (runtime: SessionRuntime, closeWithFocus: (focus: VoidFunction) => void) => JSX.Element

// Embedded session tools share a dialog lifecycle instead of mounting the main app's plugin host.
export function useSessionDialog(input: {
  title: () => string
  loading: () => string
  failed: () => string
  containerClass: string
}) {
  const dialog = useDialog()
  const owner = new AbortController()
  onCleanup(() => abort(owner))

  return (render: SessionDialogBody, returnFocus?: HTMLElement) => {
    const runtime = currentRuntime()
    if (!runtime || runtime.signal.aborted) return
    const signal = AbortSignal.any([runtime.signal, owner.signal])
    const title = runtime.view().session.title
    let afterClose: VoidFunction | undefined

    void openScopedDialog(dialog, {
      signal,
      render: (layer) => (
        <Dialog
          containerClass={input.containerClass}
          onCloseAutoFocus={(event) => {
            // A show following a command dialog can inherit its earlier focus origin.
            // An explicit header opener owns final focus; commands keep the provider's caret restoration.
            if (signal.aborted || dialog.active) return
            if (afterClose) {
              event.preventDefault()
              afterClose()
              return
            }
            if (!returnFocus?.isConnected) return
            event.preventDefault()
            returnFocus.focus({ preventScroll: true })
          }}
        >
          <DialogHeader>
            <DialogTitle>{input.title()}</DialogTitle>
            <span class="truncate text-12-regular text-text-weak" title={title}>
              {title}
            </span>
          </DialogHeader>
          <DialogBody class="min-h-0 flex-1 gap-0 overflow-hidden !p-0">
            <ErrorBoundary
              fallback={
                <div class="p-6" role="alert">
                  {input.failed()}
                </div>
              }
            >
              {/* Only the tool's first lazy module load suspends; the dialog keeps its fixed size. */}
              <Suspense
                fallback={
                  <div class="p-6" role="status">
                    {input.loading()}
                  </div>
                }
              >
                {render(runtime, (focus) => {
                  if (!layer.active()) return
                  afterClose = focus
                  layer.close()
                })}
              </Suspense>
            </ErrorBoundary>
          </DialogBody>
        </Dialog>
      ),
    })
  }
}
