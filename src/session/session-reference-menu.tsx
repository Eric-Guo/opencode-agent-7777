import { Menu } from "@opencode/ui/menu"
import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { copyableSessionTitle, useCopySessionValue } from "./copy"

export type SessionReferenceMenuTarget = { sessionID: string; x: number; y: number }

export function SessionReferenceMenu(props: {
  target: SessionReferenceMenuTarget
  canOpen: () => boolean
  title: () => string | undefined
  onOpenSession: () => void
  onClose: () => void
}) {
  const language = useLanguage()
  const copy = useCopySessionValue()
  const { sessionID, x, y } = props.target
  const selector = `[data-session-reference][data-session-id="${CSS.escape(sessionID)}"]`
  const active = document.activeElement
  const source = document.elementFromPoint(x, y)?.closest(selector) ?? active?.closest(selector)
  const parent = source?.parentElement
  const index = parent && source ? Array.from(parent.querySelectorAll(selector)).indexOf(source) : -1
  const dialog = source?.closest<HTMLElement>('[role="dialog"]')
  const focusVisible = source?.matches(":focus-visible")

  function restoreFocus() {
    // The shared renderer replaces the reference button when its title changes.
    const opener = source?.isConnected ? source : parent?.querySelectorAll(selector)[index]
    const fallback = active instanceof HTMLElement && active.isConnected && active !== document.body ? active : dialog
    const element = opener instanceof HTMLButtonElement ? opener : fallback
    if (element?.isConnected) element.focus({ preventScroll: true, focusVisible })
  }

  return (
    <Menu
      open
      modal={false}
      placement="bottom-start"
      gutter={2}
      getAnchorRect={() => ({ x, y, width: 0, height: 0 })}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <Menu.Portal mount={dialog?.closest<HTMLElement>("[data-dialog-layer]") ?? undefined}>
        <Menu.Content
          aria-label={language.t("session.reference.actions")}
          data-owns-escape
          onCloseAutoFocus={(event) => {
            if (event.defaultPrevented) return
            event.preventDefault()
            restoreFocus()
          }}
        >
          <Show when={props.canOpen()}>
            <Menu.Item
              onSelect={() => {
                if (!props.canOpen()) return
                props.onClose()
                // The transcript captures the currently focused element as its return destination.
                restoreFocus()
                props.onOpenSession()
              }}
            >
              {language.t("session.reference.open")}
            </Menu.Item>
          </Show>
          <Menu.Item onSelect={() => void copy(sessionID)}>{language.t("session.reference.copyID")}</Menu.Item>
          <Show when={copyableSessionTitle(props.title())}>
            {(title) => (
              <Menu.Item onSelect={() => void copy(title())}>{language.t("session.reference.copyTitle")}</Menu.Item>
            )}
          </Show>
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  )
}
