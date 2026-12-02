import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { ErrorBoundary, Suspense, createEffect, on, onCleanup, type JSX } from "solid-js"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { currentRuntime } from "@/runtime/server/session-store-compact"

// Embedded session tools share a dialog lifecycle instead of mounting the main app's plugin host.
export function useSessionDialog(input: {
  id: string
  title: () => string
  loading: () => string
  failed: () => string
  containerClass: string
  render: (runtime: SessionRuntime, closeWithFocus: (focus: VoidFunction) => void) => JSX.Element
}) {
  const dialog = useDialog()
  createEffect(on(currentRuntime, () => dialog.close(input.id), { defer: true }))
  onCleanup(() => dialog.close(input.id))

  return (returnFocus?: HTMLElement) => {
    const runtime = currentRuntime()
    if (!runtime || runtime.signal.aborted) return
    const title = runtime.view().session.title
    let afterClose: VoidFunction | undefined
    const closeWithFocus = (focus: VoidFunction) => {
      afterClose = focus
      dialog.close(input.id)
    }

    void dialog.show(
      () => (
        <Dialog
          containerClass={input.containerClass}
          onCloseAutoFocus={(event) => {
            // A show following a command dialog can inherit its earlier focus origin.
            // An explicit header opener owns final focus; commands keep the provider's caret restoration.
            if (currentRuntime() !== runtime || runtime.signal.aborted || dialog.active) return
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
                {input.render(runtime, closeWithFocus)}
              </Suspense>
            </ErrorBoundary>
          </DialogBody>
        </Dialog>
      ),
      undefined,
      input.id,
      runtime.signal,
    )
  }
}
