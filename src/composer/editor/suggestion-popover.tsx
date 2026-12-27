import { useI18n } from "@opencode/ui/context/i18n"
import { FileIcon } from "@opencode/ui/file-icon"
import { Icon } from "@opencode/ui/icon"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { PickerSearchField } from "@/shell/commands/picker-search-field"
import { readCards } from "../comment-note"
import { isAttachment, promptText } from "../prompt-parts"
import type { ComposerHistoryEntry, ComposerSuggestion } from "../types"

const COMPOSER_SUGGESTION_MAX_HEIGHT = 320
const COMPOSER_SUGGESTION_ROW_HEIGHT = 28
const COMPOSER_SUGGESTION_ROW_PEEK = 18
const COMPOSER_SUGGESTION_TOP_PADDING = 8
const COMPOSER_SUGGESTION_SEARCH_HEIGHT = 28
const COMPOSER_SUGGESTION_CONTEXT_RESERVE = 80

export function ComposerEditorPopover(props: {
  label: string
  emptyLabel: string
  items: ComposerSuggestion[]
  activeID?: string
  activeOptionID?: string
  listID: string
  optionID: (item: ComposerSuggestion) => string
  search?: {
    type: "command-menu" | "history"
    value: string
    label: string
    placeholder: string
    onValueChange: (value: string) => void
    onKeyDown: (event: KeyboardEvent) => void
  }
  boundary?: () => HTMLElement | undefined
  viewportRef: (element: HTMLElement | undefined) => void
  historyPreview?: ComposerHistoryEntry
  onDismiss?: () => void
  onActiveChange: (item: ComposerSuggestion) => void
  onSelect: (item: ComposerSuggestion) => void
}) {
  const i18n = useI18n()
  const language = useLanguage()
  const [maxHeight, setMaxHeight] = createSignal(COMPOSER_SUGGESTION_MAX_HEIGHT)
  const search = createMemo(() => props.search !== undefined)
  let popup!: HTMLDivElement
  onCleanup(() => props.viewportRef(undefined))

  createEffect(() => {
    const onDismiss = props.onDismiss
    if (!onDismiss) return
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !popup.contains(event.target)) onDismiss()
    }
    document.addEventListener("pointerdown", dismiss)
    document.addEventListener("focusin", dismiss)
    onCleanup(() => {
      document.removeEventListener("pointerdown", dismiss)
      document.removeEventListener("focusin", dismiss)
    })
  })

  const previewText = createMemo(() => {
    const entry = props.historyPreview
    if (!entry) return
    return (
      [
        promptText(entry.prompt),
        ...entry.prompt.filter(isAttachment).map((attachment) => attachment.filename),
        ...readCards(entry.metadata).flatMap((card) =>
          card.type === "quote" ? [card.text, card.comment] : [card.comment],
        ),
      ]
        .filter((content) => content?.trim())
        .join("\n") || i18n.t("ui.promptInput.history.contextOnly")
    )
  })

  createEffect(() => {
    const element = props.boundary?.()
    // Session transitions can briefly leave a detached boundary with a zero height.
    const boundary = element?.isConnected ? element : undefined
    const hasSearch = search()
    const resize = () =>
      setMaxHeight(composerSuggestionMaxHeight(boundary?.clientHeight ?? COMPOSER_SUGGESTION_MAX_HEIGHT * 2, hasSearch))
    resize()
    if (!boundary) return
    const observer = new ResizeObserver(resize)
    observer.observe(boundary)
    onCleanup(() => observer.disconnect())
  })

  return (
    <div
      ref={popup}
      data-component="composer-suggestions"
      class="absolute inset-x-0 -top-2 z-40 flex -translate-y-full flex-col gap-2"
      style={{ "max-height": `${maxHeight()}px` }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <MenuScroll
        role="region"
        aria-label={i18n.t("ui.scrollView.ariaLabel")}
        tabIndex={props.search?.type === "history" ? -1 : 0}
        viewportRef={props.viewportRef}
        class="flex-1 rounded-xl bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)] [&_[data-slot=menu-scroll-content]]:flex [&_[data-slot=menu-scroll-content]]:flex-col"
        viewportClass="scroll-pb-[18px] p-2 outline-none"
      >
        <Show when={props.search?.type} keyed>
          {(type) => {
            let focusFrame: number | undefined
            onCleanup(() => {
              if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
            })
            return (
              <div class="shrink-0" classList={{ "pb-2": type === "history", "px-2": type === "command-menu" }}>
                <PickerSearchField
                  ref={(element) => {
                    focusFrame = requestAnimationFrame(() => element.isConnected && element.focus())
                  }}
                  value={props.search?.value ?? ""}
                  onQuery={(value) => props.search?.onValueChange(value)}
                  role="combobox"
                  aria-label={props.search?.label}
                  aria-expanded="true"
                  aria-autocomplete="list"
                  aria-controls={props.listID}
                  aria-activedescendant={props.activeOptionID}
                  placeholder={props.search?.placeholder}
                  class="w-full"
                  onKeyDown={(event) => props.search?.onKeyDown(event)}
                  onMouseDown={(event) => event.stopPropagation()}
                />
              </div>
            )
          }}
        </Show>
        <div id={props.listID} role="listbox" aria-label={props.label} class="flex flex-col">
          <For each={props.items}>
            {(item) => (
              <button
                id={props.optionID(item)}
                type="button"
                role="option"
                aria-selected={props.activeID === item.id}
                tabIndex={-1}
                data-suggestion-id={item.id}
                title={item.mention?.type === "session" ? item.mention.id : undefined}
                data-active={props.activeID === item.id ? "" : undefined}
                class="flex h-7 w-full shrink-0 items-center gap-2 rounded-md px-2 py-1 text-start hover:bg-v2-overlay-simple-overlay-hover"
                classList={{ "bg-v2-overlay-simple-overlay-hover": props.activeID === item.id }}
                onPointerMove={() => props.onActiveChange(item)}
                onClick={() => props.onSelect(item)}
              >
                <div class="flex min-w-0 flex-1 items-center gap-2">
                  <ComposerSuggestionIcon item={item} />
                  <bdi
                    dir="auto"
                    class="text-v2-text-text-base"
                    classList={{
                      "min-w-0 truncate": item.kind === "history" || item.kind === "session",
                      "shrink-0": item.kind !== "history" && item.kind !== "session",
                    }}
                  >
                    {item.kind === "history"
                      ? item.label.trim() || item.description || i18n.t("ui.promptInput.history.contextOnly")
                      : item.label}
                  </bdi>
                  <Show when={item.description && (item.kind !== "history" || item.label.trim())}>
                    <span class="min-w-0 truncate text-v2-text-text-muted">{item.description}</span>
                  </Show>
                </div>
                <Show when={item.keybind?.length}>
                  <span class="shrink-0 text-v2-text-text-muted">{item.keybind?.join("+")}</span>
                </Show>
              </button>
            )}
          </For>
        </div>
        <Show when={props.items.length === 0}>
          <div class="px-2 py-1 text-v2-text-text-muted" role="status">
            {props.emptyLabel}
          </div>
        </Show>
      </MenuScroll>
      <Show when={previewText()}>
        {(text) => (
          <div
            data-slot="composer-history-preview"
            role="region"
            aria-label={language.t("prompt.history.preview")}
            class="shrink-0 overflow-hidden rounded-xl bg-v2-background-bg-base px-4 py-2 text-[13px] leading-5 text-v2-text-text-base shadow-[var(--v2-elevation-raised)]"
            style={{ "max-height": `${Math.min(76, maxHeight() / 3)}px` }}
          >
            <div dir="auto" class="line-clamp-3 whitespace-pre-wrap break-words">
              {text()}
            </div>
          </div>
        )}
      </Show>
    </div>
  )
}

function composerSuggestionMaxHeight(boundaryHeight: number, search: boolean) {
  const reserve = Math.min(COMPOSER_SUGGESTION_CONTEXT_RESERVE, boundaryHeight / 4)
  const limit = Math.min(COMPOSER_SUGGESTION_MAX_HEIGHT, boundaryHeight - reserve)
  const chrome = COMPOSER_SUGGESTION_TOP_PADDING + (search ? COMPOSER_SUGGESTION_SEARCH_HEIGHT : 0)
  if (limit < chrome + COMPOSER_SUGGESTION_ROW_HEIGHT + COMPOSER_SUGGESTION_ROW_PEEK) return limit
  return (
    chrome +
    Math.floor((limit - chrome - COMPOSER_SUGGESTION_ROW_PEEK) / COMPOSER_SUGGESTION_ROW_HEIGHT) *
      COMPOSER_SUGGESTION_ROW_HEIGHT +
    COMPOSER_SUGGESTION_ROW_PEEK
  )
}

function ComposerSuggestionIcon(props: { item: ComposerSuggestion }) {
  if (props.item.kind === "session") return <Icon name="comment" size="small" class="shrink-0" />
  if (props.item.kind === "agent") return <Icon name="brain" size="small" class="shrink-0 text-icon-info-active" />
  if (props.item.kind === "skill") return <Icon name="post-skill" size="small" class="shrink-0" />
  if (props.item.kind === "command" || props.item.kind === "history") return null
  return (
    <FileIcon
      node={{ path: props.item.path ?? props.item.label, type: props.item.kind === "reference" ? "directory" : "file" }}
      class="size-4 shrink-0"
    />
  )
}
