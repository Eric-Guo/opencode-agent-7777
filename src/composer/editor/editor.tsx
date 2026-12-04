import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { createAnimatedPresence } from "@opencode/ui/motion/presence"
import { FileIcon } from "@opencode/ui/file-icon"
import { Loader } from "@opencode/ui/loader"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { ProviderIcon } from "@opencode/ui/provider-icon"
import { useI18n } from "@opencode/ui/context/i18n"
import { Button } from "@opencode/ui/button"
import { Keybind } from "@opencode/ui/keybind"
import { Menu } from "@opencode/ui/menu"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { Tooltip } from "@opencode/ui/tooltip"
import { TextInput } from "@opencode/ui/text-input"
import { AttachmentCard } from "@opencode/session-ui/attachment-card"
import { CommentCard, commentCardTarget, quoteTooltip } from "@opencode/session-ui/comment-card"
import { typeLabel } from "@opencode/session-ui/message-file"
import "../attachments/attachments.css"
import "./editor.css"
import { useLanguage } from "@/runtime/i18n/language"
import { ACCEPTED_FILE_TYPES } from "@/runtime/platform/file-picker"
import { createMenuDismissController } from "@/shell/commands/menu-dismiss"
import type {
  ComposerAttachment,
  ComposerComment,
  ComposerHistoryEntry,
  ComposerOption,
  ComposerSuggestion,
} from "../types"
import type { ComposerEditorModel, ComposerSelectControl } from "./interaction"
import type { ComposerMode } from "../suggestions/machine"
import { readCards } from "../comment-note"
import { isAttachment, promptText } from "../prompt-parts"
import {
  editorMatchesPrompt,
  getCursorPosition,
  isEditorDomBlank,
  isPromptInlineBlank,
  parseComposerEditor,
  renderComposerEditor,
  revealComposerCursor,
} from "./dom"
import {
  INITIAL_EDITOR_SYNC_STATE,
  INPUT_PARSED,
  INPUT_PARSED_BLANK,
  storeChanged,
  transitionEditorSync,
} from "./machine"

export type {
  ComposerAttachment,
  ComposerCapabilities,
  ComposerComment,
  ComposerOption,
  ComposerPersistedState,
  ComposerPrompt,
  ComposerSuggestion,
} from "../types"

export type { ComposerMode } from "../suggestions/machine"

const COMPOSER_SUGGESTION_MAX_HEIGHT = 320
const COMPOSER_SUGGESTION_ROW_HEIGHT = 28
const COMPOSER_SUGGESTION_ROW_PEEK = 18
const COMPOSER_SUGGESTION_TOP_PADDING = 8
const COMPOSER_SUGGESTION_SEARCH_HEIGHT = 28
const COMPOSER_SUGGESTION_CONTEXT_RESERVE = 80

export type ComposerLabels = {
  empty: string
  commands: string
  dropFiles: string
  removeAttachment: string
  prompt: string
  normalPlaceholder: string
  shellPlaceholder: string
  add: string
  attach: string
  context: string
  shell: string
  chooseAgent: string
  chooseModel: string
  chooseVariant: string
  send: string
  stop: string
}

export type ComposerEditorProps = {
  controller: ComposerEditorModel
  disabled?: boolean
  readOnly?: boolean
  borderUnderlay?: boolean
  class?: string
  agentControl?: JSX.Element
  modelControl?: JSX.Element
  addMenuVisible?: boolean
  modelControlsVisible?: boolean
  attachKeybind?: string[]
  attachShortcut?: string
  alternateKeybind?: string[]
  exitShellKeybind?: string[]
  suggestionBoundary?: () => HTMLElement | undefined
  labels?: Partial<ComposerLabels>
}

export function ComposerEditor(props: ComposerEditorProps) {
  const i18n = useI18n()
  const language = useLanguage()
  const state = props.controller.state
  const view = props.controller.view
  const labels = createMemo<ComposerLabels>(() => ({
    empty: i18n.t("ui.promptInput.noMatchingItems"),
    commands: i18n.t("ui.promptInput.commands"),
    dropFiles: i18n.t("ui.promptInput.dropFiles"),
    removeAttachment: i18n.t("ui.promptInput.removeAttachment"),
    prompt: i18n.t("ui.promptInput.label"),
    normalPlaceholder: i18n.t("ui.promptInput.placeholder.normal", { slash: "/", at: "@" }),
    shellPlaceholder: i18n.t("ui.promptInput.placeholder.shell"),
    add: i18n.t("ui.promptInput.add"),
    attach: i18n.t("ui.promptInput.attachments"),
    context: i18n.t("ui.promptInput.context"),
    shell: i18n.t("ui.promptInput.shell"),
    chooseAgent: i18n.t("ui.promptInput.chooseAgent"),
    chooseModel: i18n.t("ui.promptInput.chooseModel"),
    chooseVariant: i18n.t("ui.promptInput.chooseVariant"),
    send: i18n.t("ui.promptInput.send"),
    stop: i18n.t("ui.promptInput.stop"),
    ...props.labels,
  }))
  let editor: HTMLDivElement | undefined
  let viewport: HTMLDivElement | undefined
  let controlsViewport!: HTMLDivElement
  let controlsContent!: HTMLDivElement
  const [overflow, setOverflow] = createStore({ start: false, end: false })
  const updateOverflow = () => {
    const offset = Math.abs(controlsViewport.scrollLeft)
    setOverflow({
      start: offset > 1,
      end: controlsViewport.scrollWidth - controlsViewport.clientWidth - offset > 1,
    })
  }
  onMount(() => {
    const observer = new ResizeObserver(updateOverflow)
    observer.observe(controlsViewport)
    observer.observe(controlsContent)
    updateOverflow()
    onCleanup(() => observer.disconnect())
  })
  let sync = INITIAL_EDITOR_SYNC_STATE
  const updateCursor = () => {
    if (!editor || !window.getSelection()?.isCollapsed) return
    props.controller.onCursor(getCursorPosition(editor))
  }
  const mode = props.controller.mode
  const buttons = createMemo(() => ({
    opacity: mode() === "normal" ? 1 : 0,
    "pointer-events": mode() === "normal" ? ("auto" as const) : ("none" as const),
    transition: "opacity 200ms ease",
  }))

  createEffect(() => {
    const parts = props.controller.parts()
    if (!editor) return
    const matches = editorMatchesPrompt(editor, parts)
    const blank = !matches && isPromptInlineBlank(parts) && isEditorDomBlank(editor)
    const step = transitionEditorSync(sync, storeChanged(matches, blank))
    sync = step.state
    if (step.render) renderComposerEditor(editor, parts)
  })

  const search = () => {
    const popover = state.popover
    if (popover.type !== "command-menu" && popover.type !== "history") return
    const history = popover.type === "history"
    return {
      type: popover.type,
      value: popover.query,
      label: history ? i18n.t("ui.promptInput.history") : labels().commands,
      placeholder: history ? i18n.t("ui.promptInput.history.search") : "/",
      onValueChange: props.controller.setQuery,
      onKeyDown: props.controller.onKeyDown,
    }
  }
  const inlineSuggestions = () =>
    !view.draftOnly && (state.popover.type === "command-inline" || state.popover.type === "context")

  return (
    <div class={`relative size-full flex flex-col gap-0 ${props.class ?? ""}`}>
      <input
        ref={props.controller.setFileInput}
        type="file"
        multiple
        accept={ACCEPTED_FILE_TYPES.join(",")}
        class="hidden"
        onCancel={props.controller.cancelAttachments}
        onChange={(event) => {
          const list = event.currentTarget.files
          if (list) props.controller.acceptPickedFiles(Array.from(list))
          event.currentTarget.value = ""
        }}
      />
      <Show when={!view.draftOnly && state.popover.type !== "closed"}>
        <ComposerEditorPopover
          label={
            state.popover.type === "history"
              ? i18n.t("ui.promptInput.history")
              : state.popover.type === "context"
                ? labels().context
                : labels().commands
          }
          emptyLabel={state.popover.type === "history" ? i18n.t("ui.promptInput.noMatchingItems") : labels().empty}
          items={props.controller.suggestions()}
          boundary={props.suggestionBoundary}
          activeID={props.controller.activeSuggestionID()}
          activeOptionID={props.controller.activeSuggestionOptionID()}
          listID={props.controller.suggestionListID}
          optionID={props.controller.suggestionOptionID}
          viewportRef={props.controller.setSuggestionScroller}
          search={search()}
          historyPreview={props.controller.historyPreview()}
          onDismiss={state.popover.type === "history" ? props.controller.dismissHistory : undefined}
          onActiveChange={(item) => props.controller.setActiveSuggestion(item.id)}
          onSelect={(item) => props.controller.dispatch({ type: "popover.select", item })}
        />
      </Show>
      <Show when={view.notice?.()}>
        {(notice) => (
          <div
            data-component="composer-notice"
            class="mb-2 flex items-start gap-2 rounded-lg bg-v2-background-bg-base px-3 py-2 text-[13px] leading-text-base text-v2-text-text-muted"
            role="status"
          >
            <Icon name="warning" size="small" class="mt-0.5 shrink-0 text-icon-warning-base" />
            <span>{notice()}</span>
          </div>
        )}
      </Show>
      <Show when={props.controller.preparingAttachments()}>
        <div class="flex items-center gap-2 px-3 py-2 text-[13px] leading-5 text-v2-text-text-muted" role="status">
          <Loader class="size-4 shrink-0" />
          <span>{language.t("prompt.attachments.preparing")}</span>
          <Button type="button" variant="ghost-muted" size="small" onClick={props.controller.cancelPendingAttachments}>
            {language.t("prompt.attachments.cancel")}
          </Button>
        </div>
      </Show>
      <form
        data-component="composer"
        data-dock-border-underlay={props.borderUnderlay ? "true" : undefined}
        class="group/composer relative min-h-[96px] w-full overflow-clip rounded-xl bg-v2-background-bg-base"
        classList={{
          "shadow-[var(--v2-elevation-raised)]": !props.borderUnderlay,
        }}
        onSubmit={(event) => {
          event.preventDefault()
          if (!props.disabled) props.controller.submit()
        }}
        onDragEnter={(event) => {
          if (!props.disabled) props.controller.onDragEnter(event)
        }}
        onDragOver={(event) => {
          if (!props.disabled) props.controller.onDragOver(event)
        }}
        onDragLeave={props.controller.onDragLeave}
        onDrop={(event) => {
          if (!props.disabled) props.controller.onDrop(event)
        }}
      >
        <Show when={state.drag === "active"}>
          <div class="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-xl bg-v2-background-bg-base/90 text-v2-text-text-base">
            {labels().dropFiles}
          </div>
        </Show>

        <Show when={mode() === "normal"}>
          <ComposerAttachments
            attachments={props.controller.attachments()}
            comments={props.controller.comments()}
            activeCommentID={state.activeContextID}
            removeLabel={labels().removeAttachment}
            disabled={props.disabled}
            onAttachmentClick={props.controller.openAttachment}
            onAttachmentRemove={(attachment) => props.controller.removeAttachment(attachment.id)}
            onCommentClick={(comment) => props.controller.toggleContext(comment.key)}
            onCommentRemove={(comment) => props.controller.removeContext(comment.key)}
          />
        </Show>

        <div
          data-component="composer-scroll"
          data-scrollable
          role="region"
          aria-label={i18n.t("ui.scrollView.ariaLabel")}
          tabIndex={-1}
          class="relative min-h-[60px] max-h-[180px] overflow-y-auto outline-none"
          ref={(element) => {
            viewport = element
          }}
        >
          <div
            ref={(element) => {
              editor = element
              props.controller.setEditor(element)
            }}
            data-component="composer-editor"
            role="textbox"
            aria-multiline="true"
            aria-label={labels().prompt}
            aria-autocomplete={inlineSuggestions() ? "list" : undefined}
            aria-controls={inlineSuggestions() ? props.controller.suggestionListID : undefined}
            aria-activedescendant={inlineSuggestions() ? props.controller.activeSuggestionOptionID() : undefined}
            dir={mode() === "normal" ? "auto" : "ltr"}
            contenteditable={!props.disabled && !props.readOnly}
            autocapitalize={mode() === "normal" ? "sentences" : "off"}
            autocorrect={mode() === "normal" ? "on" : "off"}
            spellcheck={mode() === "normal"}
            // @ts-expect-error
            autocomplete="off"
            class="relative z-10 block min-h-[60px] w-full whitespace-pre-wrap bg-transparent ps-4 pe-[var(--composer-scroll-end)] pt-4 pb-2 text-[13px] font-[440] leading-5 text-v2-text-text-base focus:outline-none [&_[data-mention=file]]:text-syntax-property [&_[data-mention=agent]]:text-syntax-type [&_[data-mention=reference]]:text-syntax-keyword"
            classList={{ "font-mono!": mode() === "shell", "opacity-50": props.disabled }}
            style={{
              "unicode-bidi": mode() === "normal" ? "plaintext" : undefined,
              "text-align": "start",
            }}
            onInput={(event) => {
              const cursor = getCursorPosition(event.currentTarget)
              const prompt = parseComposerEditor(event.currentTarget)
              const attachments = props.controller.parts().filter(isAttachment)
              sync = transitionEditorSync(
                sync,
                event.currentTarget.firstChild && isPromptInlineBlank(prompt) ? INPUT_PARSED_BLANK : INPUT_PARSED,
              ).state
              props.controller.onInput(promptText(prompt), [...prompt, ...attachments], cursor)
            }}
            onKeyDown={(event) => {
              if (!view.draftOnly && props.controller.onKeyDown(event)) return
              const mod = event.metaKey || event.ctrlKey
              if (mod && event.key === "ArrowUp" && !event.shiftKey && !event.altKey) {
                if (view.submit.queue?.editFirst?.()) event.preventDefault()
                return
              }
              if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                event.preventDefault()
                if (event.repeat) return
                props.controller.submit(mod ? { alternate: true } : undefined)
              }
            }}
            onKeyUp={updateCursor}
            onPointerUp={updateCursor}
            onPaste={(event) => {
              props.controller.onPaste(event)
              requestAnimationFrame(() => revealComposerCursor(editor, viewport))
            }}
            onFocus={() => props.controller.dispatch({ type: "focus.editor" })}
          />
          <Show when={!props.controller.value()}>
            <div
              dir={mode() === "normal" ? "auto" : "ltr"}
              class="pointer-events-none absolute inset-x-0 top-0 ps-4 pe-[var(--composer-scroll-end)] pt-4 text-[13px] font-[440] leading-5 text-v2-text-text-faint"
              classList={{ "font-mono!": mode() === "shell" }}
              style={{ "unicode-bidi": mode() === "normal" ? "plaintext" : undefined, "text-align": "start" }}
            >
              {view.placeholder?.() ?? (mode() === "shell" ? labels().shellPlaceholder : labels().normalPlaceholder)}
            </div>
          </Show>
        </div>

        <div class="flex h-11 items-center px-2">
          <div
            class="flex shrink-0 items-center"
            aria-hidden={mode() === "shell"}
            inert={mode() === "shell" ? true : undefined}
            style={buttons()}
          >
            <Show when={props.addMenuVisible !== false}>
              <ComposerEditorAddMenu
                owner={props.controller.owner}
                disabled={view.draftOnly || props.disabled || mode() === "shell"}
                title={labels().add}
                keybind={props.attachKeybind ?? ["Mod", "U"]}
                attachLabel={labels().attach}
                attachShortcut={props.attachShortcut ?? "Mod+U"}
                commandsLabel={labels().commands}
                contextLabel={labels().context}
                shellLabel={labels().shell}
                historyLabel={i18n.t("ui.promptInput.history")}
                onHistory={props.controller.hasHistory() ? props.controller.openHistory : undefined}
                onAttach={props.controller.attach}
                onCommands={props.controller.capabilities.commands ? () => props.controller.openCommands() : undefined}
                onContext={props.controller.capabilities.context ? () => props.controller.openContext() : undefined}
                onShell={props.controller.capabilities.shell ? () => props.controller.openShell() : undefined}
              />
            </Show>
          </div>
          <div
            ref={controlsViewport}
            data-slot="composer-controls"
            data-scrollable
            data-overflow-start={overflow.start}
            data-overflow-end={overflow.end}
            class="ms-1 me-3 h-full min-w-0 flex-1 overflow-x-auto overscroll-x-contain no-scrollbar"
            onScroll={updateOverflow}
            aria-hidden={mode() === "shell"}
            inert={mode() === "shell" ? true : undefined}
            style={buttons()}
          >
            <div ref={controlsContent} class="flex h-full w-max min-w-full items-center gap-1">
              <Show
                when={props.agentControl}
                fallback={
                  <Show when={view.agent} keyed>
                    {(control) => (
                      <ComposerEditorConfiguredSelect
                        title={labels().chooseAgent}
                        keybind={["Mod", "."]}
                        control={control}
                      />
                    )}
                  </Show>
                }
              >
                {props.agentControl}
              </Show>
              <Show when={props.modelControlsVisible ?? true}>
                {props.modelControl}
                <Show when={view.variant} keyed>
                  {(control) => (
                    <Show when={control.options().length > 1}>
                      <ComposerEditorConfiguredSelect
                        title={labels().chooseVariant}
                        disabled={props.disabled}
                        keybind={["Shift", "Mod", "D"]}
                        control={control}
                        class={control.current() === "default" ? "composer-variant-default" : undefined}
                      />
                    </Show>
                  )}
                </Show>
              </Show>
            </div>
          </div>
          <div data-slot="composer-actions" class="flex shrink-0 items-center">
            <Show when={mode() === "normal"}>
              <ComposerEditorAlternateDelivery
                controller={props.controller}
                keybind={props.alternateKeybind ?? ["Mod", "Enter"]}
              />
            </Show>
            <Show when={mode() === "shell"}>
              <Button
                data-action="composer-exit-shell"
                type="button"
                variant="ghost-faint"
                size="small"
                class="me-3 gap-1.5 px-1.5"
                onClick={() => {
                  props.controller.dispatch({ type: "mode.normal" })
                  props.controller.restoreFocus()
                }}
              >
                {i18n.t("ui.promptInput.exitShell")}
                <span class="hidden sm:block">
                  <Keybind keys={props.exitShellKeybind ?? ["ESC"]} variant="neutral" />
                </span>
              </Button>
            </Show>
            <ComposerEditorSubmitButton
              mode={mode()}
              stopping={view.submit.stopping()}
              disabled={props.disabled || !props.controller.canSubmit()}
              sendLabel={labels().send}
              stopLabel={labels().stop}
              onSubmit={() => props.controller.submit()}
              onStop={props.controller.stop}
            />
          </div>
        </div>
      </form>
    </div>
  )
}

export function ComposerAttachments(props: {
  attachments: ComposerAttachment[]
  comments?: ComposerComment[]
  activeCommentID?: string
  removeLabel: string
  disabled?: boolean
  onAttachmentClick?: (attachment: ComposerAttachment) => void
  onAttachmentRemove: (attachment: ComposerAttachment) => void
  onCommentClick?: (comment: ComposerComment) => void
  onCommentRemove?: (comment: ComposerComment) => void
}) {
  const i18n = useI18n()
  return (
    <Show when={props.attachments.length > 0 || (props.comments?.length ?? 0) > 0}>
      <div data-component="composer-attachments" data-slot="composer-attachments" class="relative">
        <div
          data-slot="composer-attachments-scroll"
          data-scrollable
          class="flex flex-nowrap gap-2 overflow-x-auto no-scrollbar px-2 pt-2 pb-1"
        >
          <For each={props.comments ?? []}>
            {(comment) => (
              <div class="relative group shrink-0">
                <Tooltip
                  value={comment.type === "quote" ? quoteTooltip(comment) : comment.comment}
                  placement="top"
                  openDelay={800}
                  contentClass="max-w-[300px] break-words"
                >
                  <CommentCard
                    comment={comment.comment ?? ""}
                    target={commentCardTarget(comment)}
                    active={comment.key === props.activeCommentID}
                    onClick={() => props.onCommentClick?.(comment)}
                  />
                </Tooltip>
                <ComposerAttachmentRemoveButton
                  disabled={props.disabled}
                  onRemove={() => props.onCommentRemove?.(comment)}
                  label={props.removeLabel}
                />
              </div>
            )}
          </For>
          <For each={props.attachments}>
            {(attachment) => (
              <div class="relative group shrink-0">
                <Tooltip value={attachment.filename} placement="top" contentClass="break-all">
                  <Show
                    when={attachment.mime.startsWith("image/")}
                    fallback={
                      <AttachmentCard title={attachment.filename}>
                        {typeLabel(attachment.filename, attachment.mime, i18n.t("ui.common.file"))}
                      </AttachmentCard>
                    }
                  >
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      class="relative block w-[58px] h-[46px] rounded-[6px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                      onClick={() => props.onAttachmentClick?.(attachment)}
                    >
                      <img
                        src={attachment.blob.url}
                        alt={attachment.filename}
                        class="size-full rounded-[6px] object-cover"
                      />
                      <div class="absolute inset-0 rounded-[6px] shadow-[inset_0_0_0_0.5px_var(--v2-border-border-base)] pointer-events-none" />
                    </button>
                  </Show>
                </Tooltip>
                <ComposerAttachmentRemoveButton
                  disabled={props.disabled}
                  onRemove={() => props.onAttachmentRemove(attachment)}
                  label={props.removeLabel}
                />
              </div>
            )}
          </For>
        </div>
        <div
          data-slot="composer-attachments-fade-left"
          class="pointer-events-none absolute inset-y-0 start-0 z-10 w-6 bg-[linear-gradient(to_right,var(--v2-background-bg-base),transparent)] rtl:bg-[linear-gradient(to_left,var(--v2-background-bg-base),transparent)]"
        />
        <div
          data-slot="composer-attachments-fade-right"
          class="pointer-events-none absolute inset-y-0 end-0 z-10 w-6 bg-[linear-gradient(to_left,var(--v2-background-bg-base),transparent)] rtl:bg-[linear-gradient(to_right,var(--v2-background-bg-base),transparent)]"
        />
      </div>
    </Show>
  )
}

function ComposerAttachmentRemoveButton(props: { label: string; disabled?: boolean; onRemove: () => void }) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onRemove}
      class="absolute -top-1 -end-1 size-4 rounded-full bg-v2-icon-icon-muted outline-solid outline-1 outline-v2-icon-icon-contrast flex items-center justify-center hover-reveal group-hover:opacity-100 focus-visible:opacity-100 disabled:hidden"
      aria-label={props.label}
    >
      <Icon name="outline-xmark" class="text-v2-icon-icon-contrast" />
    </button>
  )
}

export function ComposerEditorAddMenu(props: {
  owner?: () => unknown
  disabled?: boolean
  title: string
  keybind?: string[]
  attachLabel: string
  attachShortcut?: string
  commandsLabel: string
  contextLabel: string
  shellLabel: string
  historyLabel: string
  onAttach: (afterClose?: (callback: () => void) => void) => void
  onCommands?: () => void
  onContext?: () => void
  onShell?: () => void
  onHistory?: () => boolean
}) {
  let content: HTMLDivElement | undefined
  const [open, setOpen] = createSignal(false)
  const dismiss = createMenuDismissController(
    () => content,
    () => props.owner?.(),
  )
  return (
    <Tooltip
      placement="top"
      value={
        <>
          {props.title}
          <Keybind keys={props.keybind ?? []} variant="neutral" />
        </>
      }
    >
      <Menu
        open={open()}
        gutter={6}
        modal={false}
        placement="top-start"
        onOpenChange={(next) => {
          if (next) dismiss.opened()
          setOpen(next)
        }}
      >
        <Menu.Trigger
          as={IconButton}
          data-action="composer-attach"
          type="button"
          icon={<Icon name="plus" />}
          variant="ghost-muted"
          size="large"
          disabled={props.disabled}
          aria-label={props.title}
        />
        <Menu.Portal>
          <Menu.Content
            ref={(element: HTMLDivElement) => (content = element)}
            onCloseAutoFocus={dismiss.onCloseAutoFocus}
            class="[&_[data-slot=menu-v2-item-shortcut]]:w-5 [&_[data-slot=menu-v2-item-shortcut]]:justify-center"
            style={{ "min-width": "180px" }}
          >
            <Menu.Item
              closeOnSelect={false}
              onSelect={() => {
                // File selection restores the editor; menu teardown must not steal that focus.
                dismiss.preventTriggerRestore()
                props.onAttach(dismiss.capture().afterClose)
                // Finish closing in the picker gesture so a fast keyboard reopen starts a new menu.
                setOpen(false)
              }}
              shortcut={props.attachShortcut}
            >
              {props.attachLabel}
            </Menu.Item>
            <Show when={props.onCommands || props.onContext || props.onShell || props.onHistory}>
              <Menu.Separator />
            </Show>
            <Show when={props.onCommands}>
              {(onCommands) => (
                <Menu.Item onSelect={onCommands()} shortcut="/">
                  {props.commandsLabel}
                </Menu.Item>
              )}
            </Show>
            <Show when={props.onContext}>
              {(onContext) => (
                <Menu.Item onSelect={onContext()} shortcut="@">
                  {props.contextLabel}
                </Menu.Item>
              )}
            </Show>
            <Show when={props.onShell}>
              {(onShell) => (
                <Menu.Item onSelect={onShell()} shortcut="!">
                  {props.shellLabel}
                </Menu.Item>
              )}
            </Show>
            <Show when={props.onHistory} keyed>
              {(onHistory) => (
                <Menu.Item
                  onSelect={() => {
                    if (onHistory()) dismiss.preventTriggerRestore()
                  }}
                >
                  {props.historyLabel}
                </Menu.Item>
              )}
            </Show>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    </Tooltip>
  )
}

function ComposerEditorConfiguredSelect(props: {
  title: string
  disabled?: boolean
  keybind?: string[]
  control: ComposerSelectControl
  model?: boolean
  class?: string
}) {
  const current = () => props.control.current()
  const providerID = () => props.control.options().find((option) => option.id === current())?.providerID
  return (
    <ComposerEditorSelect
      title={props.title}
      disabled={props.disabled}
      class={props.class}
      keybind={props.control.keybind?.() ?? props.keybind}
      options={props.control.options()}
      current={current()}
      currentIcon={
        <Show when={props.model && providerID()}>
          <ProviderIcon id={providerID()!} class="size-4 shrink-0 opacity-60" />
        </Show>
      }
      onSelect={props.control.onSelect}
    />
  )
}

export function ComposerEditorSelect(props: {
  title: string
  disabled?: boolean
  keybind?: string[]
  options: ComposerOption[]
  current: string
  currentIcon?: JSX.Element
  class?: string
  onOpenChange?: (open: boolean) => void
  onSelect: (id: string) => void
}) {
  return (
    <Tooltip
      placement="top"
      value={
        <>
          {props.title}
          <Keybind keys={props.keybind ?? []} variant="neutral" />
        </>
      }
    >
      <Menu gutter={6} modal={false} placement="top-start" onOpenChange={props.onOpenChange}>
        <Menu.Trigger
          as={Button}
          variant="ghost-muted"
          size="normal"
          class={`max-w-[220px] justify-start ![font-weight:440] ${props.class ?? ""}`}
          aria-label={props.title}
          disabled={props.disabled}
        >
          {props.currentIcon}
          <span class="truncate capitalize leading-5">
            {props.options.find((option) => option.id === props.current)?.label ?? props.current}
          </span>
          <span class="-ms-0.5 -me-1 flex shrink-0">
            <Icon name="chevron-down" />
          </span>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content>
            <Menu.RadioGroup value={props.current} onChange={props.onSelect}>
              <For each={props.options}>
                {(option) => (
                  <Menu.RadioItem value={option.id} class="capitalize" closeOnSelect>
                    {option.label}
                  </Menu.RadioItem>
                )}
              </For>
            </Menu.RadioGroup>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    </Tooltip>
  )
}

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
  const [store, setStore] = createStore({ maxHeight: COMPOSER_SUGGESTION_MAX_HEIGHT })
  const search = createMemo(() => props.search !== undefined)
  let popup!: HTMLDivElement
  let searchInput: HTMLInputElement | undefined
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
      setStore(
        "maxHeight",
        composerSuggestionMaxHeight(boundary?.clientHeight ?? COMPOSER_SUGGESTION_MAX_HEIGHT * 2, hasSearch),
      )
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
      class="absolute inset-x-0 -top-2 z-40 flex -translate-y-full flex-col overflow-hidden rounded-xl bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]"
      style={{ "max-height": `${store.maxHeight}px` }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <MenuScroll
        role="region"
        aria-label={i18n.t("ui.scrollView.ariaLabel")}
        tabIndex={props.search?.type === "history" ? -1 : 0}
        viewportRef={props.viewportRef}
        class="flex-1 [&_[data-slot=menu-scroll-content]]:flex [&_[data-slot=menu-scroll-content]]:flex-col"
        viewportClass="scroll-pb-[18px] p-2 outline-none"
      >
        <Show when={props.search?.type} keyed>
          {(_type) => (
            <div class="shrink-0 px-2">
              <TextInput
                ref={(element) => {
                  searchInput = element
                  requestAnimationFrame(() => element.isConnected && element.focus())
                }}
                value={props.search?.value}
                role="combobox"
                aria-label={props.search?.label}
                aria-expanded="true"
                aria-autocomplete="list"
                aria-controls={props.listID}
                aria-activedescendant={props.activeOptionID}
                placeholder={props.search?.placeholder}
                autocomplete="off"
                spellcheck={false}
                class="w-full"
                showClearButton={!!props.search?.value}
                onClearClick={() => {
                  props.search?.onValueChange("")
                  searchInput?.focus()
                }}
                onInput={(event) => props.search?.onValueChange(event.currentTarget.value)}
                onKeyDown={(event) => props.search?.onKeyDown(event)}
                onMouseDown={(event) => event.stopPropagation()}
              />
            </div>
          )}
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
                    classList={{ "min-w-0 truncate": item.kind === "history", "shrink-0": item.kind !== "history" }}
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
            class="shrink-0 overflow-hidden border-t border-v2-border-border-base px-4 py-2 text-[13px] leading-5 text-v2-text-text-muted"
            style={{ "max-height": `${Math.min(76, store.maxHeight / 3)}px` }}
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

// "Steer ⌘⏎" / "Queue ⌘⏎" hint next to the submit button: submits with the
// delivery opposite to what plain Enter does. Visible only while the queue
// exposes an alternate (turn running and composer holding a value), so it
// disappears on its own when the current turn ends.
function ComposerEditorAlternateDelivery(props: { controller: ComposerEditorModel; keybind: string[] }) {
  const i18n = useI18n()
  const view = props.controller.view
  const action = createMemo(() => {
    const queue = view.submit.queue
    if (!queue || !props.controller.canSubmit()) return undefined
    if (queue.editing?.()) return "steer" as const
    return queue.alternate()
  })
  const [button, setButton] = createSignal<HTMLButtonElement>()
  const presence = createAnimatedPresence(action, () => button() ?? null)
  return (
    <Show when={presence.present() && presence.value()} keyed>
      {(delivery) => (
        <Tooltip placement="top" inactive={delivery !== "steer"} value={i18n.t("ui.promptInput.steerHint")}>
          <Button
            ref={setButton}
            data-action="composer-alternate-delivery"
            type="button"
            variant="ghost-faint"
            size="small"
            class="me-3 gap-1.5 px-1.5 ![font-weight:530] duration-150 motion-reduce:animate-none"
            classList={{
              "animate-in fade-in": presence.animate() && presence.show(),
              "animate-out fade-out fill-mode-forwards": presence.animate() && !presence.show(),
            }}
            onClick={() => props.controller.submit({ alternate: true })}
          >
            {delivery === "steer" ? i18n.t("ui.promptInput.steer") : i18n.t("ui.promptInput.queue")}
            <span class="hidden sm:block">
              <Keybind keys={props.keybind} variant="neutral" />
            </span>
          </Button>
        </Tooltip>
      )}
    </Show>
  )
}

export function ComposerEditorSubmitButton(props: {
  mode: ComposerMode
  stopping: boolean
  disabled: boolean
  sendLabel: string
  stopLabel: string
  onSubmit: () => void
  onStop: () => void
}) {
  return (
    <Tooltip
      placement="top"
      inactive={!props.stopping && props.disabled}
      value={props.stopping ? props.stopLabel : props.sendLabel}
    >
      <IconButton
        data-action="composer-submit"
        type="button"
        disabled={!props.stopping && props.disabled}
        tabIndex={props.mode === "normal" ? undefined : -1}
        icon={<Icon name={props.stopping ? "stop" : props.mode === "shell" ? "arrow-undo-down" : "arrow-up"} />}
        variant="submit"
        class="size-7 rounded-md p-[6px]"
        aria-label={props.stopping ? props.stopLabel : props.sendLabel}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          if (props.stopping) {
            props.onStop()
            return
          }
          props.onSubmit()
        }}
      />
    </Tooltip>
  )
}

function ComposerSuggestionIcon(props: { item: ComposerSuggestion }) {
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
