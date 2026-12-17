import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { TextInput } from "@opencode/ui/text-input"
import { Show } from "solid-js"
import "./search-bar.css"
import { useLanguage } from "@/runtime/i18n/language"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { timelineNavigationKey } from "./navigation-keys"
import type { TimelineSearchController } from "./search-controller"

export function TimelineSearchTrigger(props: { controller: TimelineSearchController; disabled?: boolean }) {
  const language = useLanguage()
  const label = () => language.t("session.search.placeholder")
  return (
    <IconButton
      icon={<Icon name="magnifying-glass" />}
      variant="ghost-muted"
      size="small"
      aria-label={label()}
      aria-expanded={!!props.controller.view()}
      aria-keyshortcuts={usesMacShortcuts() ? "Meta+F" : "Control+F"}
      title={label() + (usesMacShortcuts() ? " (⌘F)" : " (Ctrl+F)")}
      disabled={props.disabled}
      onClick={(event) => props.controller.open(event.currentTarget)}
    />
  )
}

export function TimelineSearchBar(props: { controller: TimelineSearchController; class: string }) {
  const language = useLanguage()
  const search = props.controller

  function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    if (event.key === "Escape") search.close()
    else if (timelineNavigationKey(event, usesMacShortcuts()) === "find") search.open(event.target as HTMLElement)
    else {
      if (event.altKey || event.ctrlKey || event.metaKey || !(event.target instanceof HTMLInputElement)) return
      if (event.key === "Enter") search.move(event.shiftKey ? -1 : 1)
      else if (event.key === "ArrowDown") search.move(1)
      else if (event.key === "ArrowUp") search.move(-1)
      else return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <Show when={search.view()}>
      {(view) => (
        <div
          data-component="timeline-search-bar"
          data-owns-escape
          class={`flex shrink-0 justify-end ${props.class}`}
          on:keydown={onKeyDown}
        >
          <TextInput
            ref={search.setInput}
            class="w-[320px] max-w-full"
            type="search"
            autocomplete="off"
            spellcheck={false}
            leadingIcon={<Icon name="magnifying-glass" />}
            aria-label={language.t("session.search.placeholder")}
            placeholder={language.t("session.search.placeholder")}
            value={view().value}
            onInput={(event) => search.setValue(event.currentTarget.value)}
            trailing={
              <>
                <span role="status" class="me-1 text-12-regular tabular-nums text-v2-text-text-muted">
                  <Show when={view().value.trim()}>
                    {view().hits.length ? view().index + 1 : 0}/{view().hits.length}
                  </Show>
                </span>
                <IconButton
                  icon={<Icon name="chevron-down" class="rotate-180" />}
                  variant="ghost-muted"
                  size="small"
                  aria-label={language.t("ui.fileSearch.previousMatch")}
                  disabled={!view().hits.length}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => search.move(-1)}
                />
                <IconButton
                  icon={<Icon name="chevron-down" />}
                  variant="ghost-muted"
                  size="small"
                  aria-label={language.t("ui.fileSearch.nextMatch")}
                  disabled={!view().hits.length}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => search.move(1)}
                />
                <IconButton
                  icon={<Icon name="close" />}
                  variant="ghost-muted"
                  size="small"
                  aria-label={language.t("ui.fileSearch.close")}
                  onClick={() => search.close()}
                />
              </>
            }
          />
        </div>
      )}
    </Show>
  )
}
