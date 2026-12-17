import { Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { LineCommentEditor } from "@opencode/ui/line-comment"
import { Popover } from "@opencode/ui/popover"
import { useLanguage } from "@/runtime/i18n/language"
import type { ComposerComment } from "../types"

export function CardCommentEditor(props: {
  card: ComposerComment
  value?: string
  disabled?: boolean
  onOpenChange: (open: boolean) => void
  onInput: (value: string) => void
  onCancel: () => void
  onSave: (value: string) => void
}) {
  const language = useLanguage()
  const quote = () => props.card.type === "quote"
  const label = () => language.t(quote() ? "session.quote.edit" : "session.fileComment.edit")
  const preview = () => (props.card.type === "quote" ? props.card.text : props.card.preview)

  return (
    <Popover
      open={props.value !== undefined}
      onOpenChange={props.onOpenChange}
      placement="top-start"
      title={label()}
      class="w-[320px] !max-w-[calc(100vw-24px)] [&_[data-slot=popover-close-button]]:hidden"
      triggerAs={IconButton}
      triggerProps={{
        type: "button",
        class: "self-center",
        icon: <Icon name="edit" />,
        size: "small",
        variant: "ghost-muted",
        disabled: props.disabled,
        "aria-label": label(),
        title: label(),
      }}
    >
      <Show when={props.value !== undefined}>
        <Show when={preview()}>
          {(text) => (
            <blockquote
              class="mb-2 line-clamp-3 border-s-2 border-v2-border-border-muted ps-2 text-xs text-v2-text-text-muted"
              dir="auto"
            >
              {text()}
            </blockquote>
          )}
        </Show>
        <LineCommentEditor
          data-owns-escape
          label={label()}
          value={props.value ?? ""}
          onInput={props.onInput}
          onCancel={props.onCancel}
          onSubmit={props.onSave}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            props.onCancel()
          }}
          allowEmpty={quote()}
          autofocus={false}
          rows={3}
          placeholder={language.t(quote() ? "session.quote.optionalCommentPlaceholder" : "ui.lineComment.placeholder")}
          cancelLabel={language.t("ui.common.cancel")}
          submitLabel={language.t("common.save")}
        />
      </Show>
    </Popover>
  )
}
