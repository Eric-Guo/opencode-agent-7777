import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import type { JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { SessionRevert } from "@/session/revert"

export function HeaderActionButton(props: {
  label: string
  title?: string
  icon: JSX.Element
  padded?: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <IconButton
      variant="ghost-muted"
      class="h-[30px] w-auto min-w-[30px] rounded-full border border-v2-border-border-base bg-v2-background-bg-layer-01 text-v2-text-text-muted hover:enabled:border-v2-border-border-strong hover:enabled:bg-v2-overlay-simple-overlay-hover hover:enabled:text-v2-text-text-base disabled:opacity-55"
      classList={{ "px-2": props.padded }}
      aria-label={props.label}
      title={props.title ?? props.label}
      icon={props.icon}
      disabled={props.disabled}
      onClick={props.onClick}
    />
  )
}

export function SessionHeaderActions(props: { revert: SessionRevert }) {
  const language = useLanguage()
  return (
    <div data-slot="session-header-history-actions" class="flex items-center gap-1">
      <HeaderActionButton
        label={language.t("command.session.undo")}
        title={language.t("command.session.undo.description")}
        icon={<Icon name="arrow-undo-down" size="small" />}
        disabled={!props.revert.canUndo()}
        onClick={() => void props.revert.undo()}
      />
      <HeaderActionButton
        label={language.t("command.session.redo")}
        title={language.t("command.session.redo.description")}
        icon={<Icon name="arrow-undo-down" size="small" class="-scale-x-100" />}
        disabled={!props.revert.canRedo()}
        onClick={() => void props.revert.redo()}
      />
    </div>
  )
}
