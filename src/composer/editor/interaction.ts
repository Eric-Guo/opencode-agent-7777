import { createComputed, createEffect, createMemo, createSignal, on, onCleanup, untrack, type Accessor } from "solid-js"
import { useFilteredList } from "@opencode/ui/hooks"
import { createTypeahead } from "@opencode/ui/typeahead"
import { abort } from "@opencode/util/abort"
import { createComposerAttachments, type ComposerAttachmentConfig } from "../attachments/attachments"
import { hasComment } from "../comment-note"
import { createComposerEditorActions, type ComposerStateStoreInput } from "./actions"
import { getCursorPosition, pasteComposerText, setCursorPosition } from "./dom"
import type {
  ComposerAttachment,
  ComposerFilePart,
  ComposerCapabilities,
  ComposerComment,
  ComposerHistory,
  ComposerHistoryEntry,
  ComposerHistorySuggestion,
  ComposerOption,
  ComposerPersistedState,
  ComposerSuggestion,
} from "../types"
import {
  canStartHistory,
  createComposerInteractionState,
  selectComposerMode,
  transitionComposer,
  type ComposerInteractionCommand,
  type ComposerInteractionEvent,
  type ComposerInteractionState,
} from "../suggestions/machine"
import { clonePrompt, isAttachment, promptLength, promptText } from "../prompt-parts"
import type { ComposerQueue } from "../adapter"
import {
  INITIAL_MENTION_SEARCH_STATE,
  MENTION_FILE_DEBOUNCE_MS,
  MENTION_SEARCH_TIMEOUT_MS,
  selectMentionFiles,
  selectMentionSearchStatus,
  transitionMentionSearch,
  type MentionSearchEffect,
  type MentionSearchEvent,
} from "./mention-search-machine"

export type ComposerSelectControl = {
  options: Accessor<ComposerOption[]>
  current: Accessor<string>
  onSelect: (id: string) => void
  keybind?: Accessor<string[]>
}

export type ComposerEditorView = {
  draftOnly?: boolean
  placeholder?: Accessor<string>
  notice?: Accessor<string | undefined>
  add?: {
    onAttach: () => void
  }
  agent?: ComposerSelectControl
  variant?: ComposerSelectControl
  submit: {
    available?: Accessor<boolean>
    enabled?: Accessor<boolean>
    stopping: Accessor<boolean>
    working?: Accessor<boolean>
    queue?: ComposerQueue
    onSubmit: (options?: { alternate?: boolean }) => void
    onStop: () => void
  }
  shell?: {
    onOpen: () => void
    onClose: () => void
  }
}

export function createComposerEditor(input: {
  store: ComposerStateStoreInput
  history?: ComposerHistory
  commands: Accessor<ComposerSuggestion[]>
  context: Accessor<ComposerSuggestion[]>
  searchContextFiles: (query: string, signal?: AbortSignal) => ComposerSuggestion[] | Promise<ComposerSuggestion[]>
  searchSource?: Accessor<unknown>
  openAttachment?: (attachment: ComposerAttachment) => void
  openContext?: (key: string) => void
  onContextRemove?: (item: ComposerComment) => void
  onEditor?: (element: HTMLElement) => void
  onSuggestionSelect?: (item: ComposerSuggestion) => (() => void) | void
  view: ComposerEditorView
  attachments?: ComposerAttachmentConfig
  capabilities?: ComposerCapabilities
  onChange?: () => void
  identity?: Accessor<unknown>
  scope?: Accessor<unknown>
}) {
  let editor: HTMLElement | undefined
  let fileInput: HTMLInputElement | undefined
  let suggestionScroller: HTMLElement | undefined
  onCleanup(() => {
    cancelFocus()
    editor = undefined
    fileInput = undefined
    suggestionScroller = undefined
  })
  const draft = createComposerEditorActions(input.store, input.onChange)
  const capabilities = {
    get commands() {
      return input.capabilities?.commands !== false
    },
    context: input.capabilities?.context !== false,
    shell: input.capabilities?.shell !== false,
  }
  // Whole snapshots stay outside mutable Solid stores, including the saved history draft.
  const [readState, writeState] = createSignal(createComposerInteractionState())
  const state: ComposerInteractionState = {
    get popover() {
      return readState().popover
    },
    get drag() {
      return readState().drag
    },
    get focus() {
      return readState().focus
    },
    get activeContextID() {
      return readState().activeContextID
    },
    get history() {
      return readState().history
    },
  }
  const mode = () => selectComposerMode(draft.state)
  const scope = () => input.scope?.() ?? input.attachments?.scope?.() ?? draft.state
  createEffect(
    on(
      [() => input.identity?.(), scope, () => draft.state],
      () => {
        cancelFocus()
        dispatch({ type: "owner.changed" })
      },
      { defer: true },
    ),
  )
  createEffect(
    on(
      mode,
      (mode) => {
        cancelFocus()
        dispatch({ type: "mode.synced", mode })
      },
      { defer: true },
    ),
  )

  let focusFrame: { id: number } | undefined
  const cancelFocus = () => {
    const frame = focusFrame
    focusFrame = undefined
    if (frame) globalThis.cancelAnimationFrame?.(frame.id)
  }
  const captureFocusOwner = () => {
    const target = editor
    const identity = input.identity?.()
    const ownerScope = scope()
    const store = draft.state
    return () =>
      editor === target &&
      !!target?.isConnected &&
      input.identity?.() === identity &&
      scope() === ownerScope &&
      draft.state === store
  }
  const scheduleFocus = (cursor: () => number, current = captureFocusOwner()) => {
    cancelFocus()
    if (!current()) return
    const frame = { id: 0 }
    focusFrame = frame
    frame.id = requestAnimationFrame(() => {
      if (focusFrame !== frame) return
      focusFrame = undefined
      if (!current()) return
      editor!.focus()
      setCursorPosition(editor, cursor())
    })
  }
  function addPart(part: ComposerPersistedState["prompt"][number]) {
    if (isAttachment(part)) return false
    if (part.type === "file" || part.type === "agent") {
      const cursor = draft.state.cursor ?? promptLength(draft.state.prompt)
      draft.addMention(part, { start: cursor, end: cursor })
      return true
    }
    draft.addText(part.content)
    return true
  }
  const attachments = input.attachments
    ? createComposerAttachments({
        ...input.attachments,
        identity: input.identity,
        capture: () => ({
          current: () => draft.state.prompt,
          cursor: () => draft.state.cursor,
          set: (prompt, cursor) => draft.setPrompt(prompt, cursor),
        }),
        editor: () => editor,
        focusEditor: () => editor?.focus(),
        addPart,
        setDraggingType: (type) => dispatch({ type: type ? "drag.enter" : "drag.leave" }),
      })
    : undefined
  const attach = (afterClose?: (callback: () => void) => void) => {
    if (!attachments) {
      input.view.add?.onAttach()
      return
    }
    const done = attachmentFocus(afterClose)
    return attachments.pick(() => {
      fileInput?.click()
    }, done)
  }
  const searchOwner = createMemo(() => ({
    identity: input.identity?.(),
    scope: scope(),
    store: draft.state,
    source: input.searchSource?.(),
  }))
  const [mentionSearch, setMentionSearch] = createSignal(INITIAL_MENTION_SEARCH_STATE)
  // Only timers and controllers live here; the machine owns admission, attempts and completion.
  const searchRuns = new Map<number, { timer: ReturnType<typeof setTimeout>; controller?: AbortController }>()
  const dispatchSearch = (event: MentionSearchEvent) => {
    const previous = untrack(mentionSearch)
    const next = transitionMentionSearch(previous, event)
    if (next.state !== previous) setMentionSearch(next.state)
    next.effects.forEach(runSearch)
  }
  const runSearch = (effect: MentionSearchEffect) => {
    const attempt = effect.attempt
    clearTimeout(searchRuns.get(attempt)?.timer)
    if (effect.type === "cancel") {
      const controller = searchRuns.get(attempt)?.controller
      searchRuns.delete(attempt)
      abort(controller)
      return
    }
    const owner = effect.owner
    if (effect.type === "debounce") {
      searchRuns.set(attempt, {
        timer: setTimeout(() => dispatchSearch({ type: "debounce.fired", attempt, owner }), MENTION_FILE_DEBOUNCE_MS),
      })
      return
    }
    const controller = new AbortController()
    searchRuns.set(attempt, {
      controller,
      timer: setTimeout(() => dispatchSearch({ type: "timed-out", attempt, owner }), MENTION_SEARCH_TIMEOUT_MS),
    })
    void Promise.try(() => input.searchContextFiles(effect.query, controller.signal)).then(
      (items) => dispatchSearch({ type: "resolved", attempt, owner, items }),
      () => dispatchSearch({ type: "failed", attempt, owner }),
    )
  }
  const contextList = useFilteredList<ComposerSuggestion>({
    get filter() {
      return state.popover.type === "context" ? state.popover.query : ""
    },
    items: (query) => {
      if (state.popover.type !== "context") return []
      const fixed = input.context().filter((item) => item.kind !== "file")
      const recent = input.context().filter((item) => item.kind === "file" && item.recent)
      const seen = new Set(recent.map((item) => item.id))
      const files = selectMentionFiles(mentionSearch(), searchOwner(), query).filter((item) => !seen.has(item.id))
      return [...fixed, ...recent, ...files]
    },
    key: (item) => item.id,
    filterKeys: ["label"],
    skipFilter: (item) => item.kind === "file" && !item.recent,
    groupBy: (item) => {
      if (item.kind === "reference") return "reference"
      if (item.kind === "skill") return "skill"
      if (item.kind === "agent") return "agent"
      if (item.kind === "resource") return "resource"
      if (item.recent) return "recent"
      return "file"
    },
    sortGroupsBy: (a, b) => {
      const order = ["reference", "skill", "agent", "resource", "recent", "file"]
      return order.indexOf(a.category) - order.indexOf(b.category)
    },
  })
  const commandList = useFilteredList<ComposerSuggestion>({
    items: () => input.commands(),
    key: (item) => item.id,
    filterKeys: ["trigger", "title"],
  })
  const list = () => (state.popover.type === "context" ? contextList : commandList)
  const suggestions = (): ComposerSuggestion[] => {
    const popover = state.popover
    if (popover.type === "closed") return []
    if (popover.type !== "history") return list().flat()

    const query = popover.query.trim().toLowerCase()
    return popover.items.filter((item) => `${item.label} ${item.description ?? ""}`.toLowerCase().includes(query))
  }
  const navigation = createTypeahead({
    items: suggestions,
    key: (item) => item.id,
    onSelect: (item) => dispatch({ type: "popover.select", item }),
  })

  const execute = (command: ComposerInteractionCommand) => {
    if (command.type === "draft.setMode") {
      draft.setMode(command.mode)
      return
    }
    if (command.type === "history.apply") {
      applyHistory(command.entry, command.position)
      return
    }
    if (command.type === "draft.setText") {
      draft.setText(command.value)
      return
    }
    if (command.type === "draft.addText") {
      draft.addText(command.value)
      return
    }
    if (command.type === "draft.prependText") {
      draft.setCursor(0)
      draft.addText(command.value)
      return
    }
    if (command.type === "mention.add") {
      if (command.item.mention) draft.addMention(command.item.mention, command.range)
      return
    }
    if (command.type === "popover.filter") {
      navigation.setActive(undefined)
      ;(command.popover === "command" ? commandList : contextList).onInput(command.query)
      return
    }
    if (command.type === "focus.editor") restoreFocus(command.cursor)
  }

  function dispatch(event: ComposerInteractionEvent) {
    const previousMode = mode()
    const result = transitionComposer(readState(), event, draft.state, capabilities)
    const action =
      event.type === "popover.select" && event.item.kind !== "history" && state.popover.type !== "history"
        ? input.onSuggestionSelect?.(event.item)
        : undefined
    if (event.type === "popover.select") {
      if (!action || state.popover.type !== "command-menu") result.commands.forEach(execute)
      if (action && event.item.kind === "command" && state.popover.type !== "command-menu") {
        draft.setPrompt(draft.state.prompt.filter(isAttachment), 0)
      }
    }
    writeState(result.state)
    if (event.type !== "popover.select") result.commands.forEach(execute)
    if (previousMode !== mode()) {
      if (mode() === "shell") input.view.shell?.onOpen()
      else input.view.shell?.onClose()
    }
    if (event.type === "popover.select") {
      if (!action) return result.handled
      action()
    }
    return result.handled
  }

  const revealActiveSuggestion = () => {
    const scroller = suggestionScroller
    const id = navigation.activeItem()?.id
    if (!scroller || !id) return
    requestAnimationFrame(() => {
      if (suggestionScroller !== scroller || navigation.activeItem()?.id !== id) return
      scroller.querySelector(`[data-suggestion-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" })
    })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const historyOpen = state.popover.type === "history"
    if (historyOpen && (event.isComposing || (event.keyCode === 229 && ["Escape", "Enter", "Tab"].includes(event.key))))
      return true
    const queue = input.view.submit.queue
    const mod = event.metaKey || event.ctrlKey
    if (!event.isComposing && event.key === "Escape" && queue?.editing?.() && queue.cancelEdit) {
      event.preventDefault()
      queue.cancelEdit()
      return true
    }
    if (!event.isComposing && mod && !event.shiftKey && !event.altKey) {
      if (event.key === "ArrowUp" && queue?.editFirst?.()) {
        event.preventDefault()
        return true
      }
      // Let the editor submit an explicit steer even when a suggestion popover is open.
      if (event.key === "Enter" && queue?.editing?.()) return false
    }
    if (
      mode() === "normal" &&
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "u"
    ) {
      event.preventDefault()
      dismissHistory()
      attach()
      return true
    }
    const ctrl = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    let handled = dispatch({
      type: "key.down",
      key: event.key,
      ctrl,
      empty: draft.state.prompt.every((part) => !("content" in part) || part.content.length === 0),
    })
    if (!handled && state.popover.type !== "closed") {
      // Keep compact completion keys. The history search also lets users extend its text selection with Shift+Arrow.
      const key =
        event.key === "Tab" || (event.key === "Enter" && !event.isComposing)
          ? "Enter"
          : ((!historyOpen || plain) && event.key === "ArrowDown") || (ctrl && event.key === "n")
            ? "ArrowDown"
            : ((!historyOpen || plain) && event.key === "ArrowUp") || (ctrl && event.key === "p")
              ? "ArrowUp"
              : undefined
      if (key === "Enter" || (key && (historyOpen || suggestions().length > 0))) {
        navigation.onKeyDown(new KeyboardEvent("keydown", { key }))
        handled = true
      }
    }
    if (handled) event.preventDefault()
    if (handled && event.key !== "Enter" && event.key !== "Tab") revealActiveSuggestion()
    if (handled) return true
    if (historyOpen && plain && (event.key === "PageUp" || event.key === "PageDown")) {
      event.preventDefault()
      return true
    }
    const stop =
      input.view.submit.working?.() &&
      ((event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "g") ||
        event.key === "Escape")
    if (stop) {
      event.preventDefault()
      input.view.submit.onStop()
      return true
    }
    if (
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.isComposing &&
      (event.key === "ArrowUp" || event.key === "ArrowDown") &&
      (event.shiftKey
        ? event.key === "ArrowUp" && openHistoryFromEditor()
        : navigateHistory(event.key === "ArrowUp" ? "up" : "down"))
    ) {
      event.preventDefault()
      return true
    }
    return event.defaultPrevented
  }

  const restoreFocus = (cursor = draft.state.cursor ?? promptLength(draft.state.prompt)) => {
    scheduleFocus(() => cursor)
  }

  const attachmentFocus = (afterClose = (callback: () => void) => callback()) => {
    const owned = captureFocusOwner()
    const current = () => owned() && !input.attachments?.isDialogActive()
    return () =>
      afterClose(() => {
        // The menu may have retired this draft before its close-focus teardown finishes.
        if (!current()) return
        scheduleFocus(() => draft.state.cursor ?? promptLength(draft.state.prompt), current)
      })
  }

  const applyHistory = (entry: ComposerHistoryEntry, position: "start" | "end") => {
    input.history?.restore?.(entry.metadata)
    const cursor = position === "start" ? 0 : promptLength(entry.prompt)
    draft.setPrompt(clonePrompt(entry.prompt), cursor)
    restoreFocus(cursor)
  }
  const caretInEditor = (element: HTMLElement) => {
    const selection = window.getSelection()
    return !!selection?.isCollapsed && element.contains(selection.anchorNode)
  }
  const hasHistory = () => {
    if (!input.history || input.view.draftOnly) return false
    const currentMode = mode()
    return input.history.hasEntries?.(currentMode) ?? input.history.entries(currentMode).length > 0
  }
  const openHistory = () => {
    if (!editor || !input.history || input.view.draftOnly || input.view.submit.available?.() === false) return false
    if (state.popover.type === "history") return false
    const entries = input.history.entries(mode())
    if (!entries.length) return false
    const items = entries.map<ComposerHistorySuggestion>((entry, index) => ({
      id: `history:${index}`,
      kind: "history",
      label: promptText(entry.prompt),
      description: entry.prompt
        .filter(isAttachment)
        .map((part) => part.filename)
        .join(", "),
      history: entry,
    }))
    const cursor = caretInEditor(editor)
      ? getCursorPosition(editor)
      : (draft.state.cursor ?? promptLength(draft.state.prompt))
    cancelFocus()
    navigation.setActive(undefined)
    return dispatch({ type: "history.open", items, cursor })
  }
  const openHistoryFromEditor = () =>
    state.popover.type === "closed" &&
    !!editor &&
    !promptText(draft.state.prompt).length &&
    caretInEditor(editor) &&
    openHistory()
  const dismissHistory = () => dispatch({ type: "history.dismiss" })

  const navigateHistory = (direction: "up" | "down") => {
    if (!input.history || !editor || state.popover.type !== "closed" || !caretInEditor(editor)) return false
    const step = {
      direction,
      text: promptText(draft.state.prompt),
      cursor: getCursorPosition(editor),
      entries: input.history.entries(mode()),
    }
    if (state.history.type === "idle" && !canStartHistory(readState(), step)) return false
    return dispatch({
      type: "history.step",
      ...step,
      saved:
        state.history.type === "browsing"
          ? state.history.saved
          : {
              prompt: clonePrompt(draft.state.prompt),
              metadata: input.history.capture?.(),
            },
    })
  }

  createComputed(() => {
    const popover = state.popover
    const owner = searchOwner()
    untrack(() =>
      dispatchSearch(
        popover.type === "context"
          ? { type: "context.changed", query: popover.query, owner }
          : { type: "context.closed" },
      ),
    )
  })
  onCleanup(() => dispatchSearch({ type: "disposed" }))

  return {
    capabilities,
    owner: createMemo(() => ({ identity: input.identity?.(), scope: scope(), store: draft.state })),
    state,
    mode,
    view: input.view,
    suggestions,
    fileSearchStatus: () =>
      state.popover.type === "context"
        ? selectMentionSearchStatus(mentionSearch(), searchOwner(), state.popover.query)
        : "ready",
    activeSuggestionID: () => navigation.activeItem()?.id,
    activeSuggestionOptionID: navigation.activeID,
    suggestionListID: navigation.listID,
    suggestionOptionID: navigation.optionID,
    setSuggestionScroller(element?: HTMLElement) {
      suggestionScroller = element
    },
    setActiveSuggestion(id: string) {
      if (state.popover.type !== "closed") navigation.setActive(id)
    },
    dispatch,
    onKeyDown,
    hasHistory,
    openHistory,
    dismissHistory,
    historyPreview() {
      const item = navigation.activeItem()
      return item?.kind === "history" ? item.history : undefined
    },
    value() {
      return promptText(draft.state.prompt)
    },
    parts() {
      return draft.state.prompt
    },
    contextItem(id: string) {
      return draft.state.context.items.find((item) => item.key === id)
    },
    comments() {
      return draft.state.context.items.filter(hasComment)
    },
    attachments(): ComposerAttachment[] {
      return draft.state.prompt.filter(isAttachment)
    },
    toggleContext(id: string) {
      dispatch({ type: "context.active", id })
      input.openContext?.(id)
    },
    removeContext(id: string) {
      const item = draft.state.context.items.find((entry) => entry.key === id)
      if (item) input.onContextRemove?.(item)
      draft.removeContext(id)
      if (state.activeContextID === id) dispatch({ type: "context.active", id })
    },
    openAttachment(attachment: ComposerAttachment) {
      input.openAttachment?.(attachment)
    },
    removeAttachment(id: string) {
      draft.removeAttachment(id)
    },
    preparingAttachments: () => attachments?.preparing() ?? false,
    cancelPendingAttachments() {
      const focus = attachmentFocus()
      attachments?.cancelPending()
      focus()
    },
    canSubmit() {
      if (attachments?.preparing()) return false
      if (input.view.submit.available?.() === false) return false
      if (input.view.draftOnly || input.view.submit.enabled?.() === false) return false
      if (input.view.submit.queue?.editing?.() && input.view.submit.queue.confirmEdit) return true
      const persisted = draft.state
      if (mode() === "shell") {
        return persisted.prompt.some((part) => "content" in part && !!part.content.trim())
      }
      if (persisted.prompt.some(isAttachment)) return true
      if (persisted.context.items.some(hasComment)) return true
      return persisted.prompt.some((part) => "content" in part && !!part.content.trim())
    },
    setEditor(element: HTMLElement) {
      editor = element
      input.onEditor?.(element)
    },
    restoreFocus,
    addFile(part: ComposerFilePart) {
      editor?.focus()
      return addPart(part)
    },
    onInput(value: string, prompt?: ComposerPersistedState["prompt"], cursor?: number) {
      cancelFocus()
      if (prompt) draft.setPrompt(prompt, cursor)
      if (input.view.draftOnly) return
      dispatch({ type: "input.changed", value, persist: !prompt })
    },
    onCursor(cursor: number) {
      if (state.popover.type !== "history") draft.setCursor(cursor)
    },
    openCommands() {
      dispatch({ type: "commands.open" })
    },
    openContext() {
      dispatch({ type: "context.open" })
    },
    openShell() {
      dispatch({ type: "mode.shell" })
    },
    submit(options?: { alternate?: boolean }) {
      if (input.view.submit.available?.() === false) return
      if (input.view.submit.enabled?.() === false) return
      if (input.view.draftOnly) return
      if (attachments?.preparing()) {
        if (input.view.submit.stopping()) input.view.submit.onStop()
        return
      }
      input.view.submit.onSubmit(options)
      dispatch({ type: "popover.close" })
    },
    stop() {
      input.view.submit.onStop()
    },
    addHistory(prompt: ComposerPersistedState["prompt"], mode: "normal" | "shell") {
      input.history?.add(prompt, mode)
      dispatch({ type: "history.reset" })
    },
    resetHistory() {
      dispatch({ type: "history.reset" })
    },
    onPaste(event: ClipboardEvent) {
      const clipboard = event.clipboardData
      if (attachments && shouldHandlePasteAsAttachment(clipboard, !!input.attachments?.readClipboardImage)) {
        void attachments.handlePaste(event)
        return
      }
      pasteComposerText(event)
    },
    onDragEnter(event: DragEvent) {
      if (attachments) return attachments.handleDragOver(event)
      event.preventDefault()
      dispatch({ type: "drag.enter" })
    },
    onDragOver(event: DragEvent) {
      if (attachments) return attachments.handleDragOver(event)
      event.preventDefault()
    },
    onDragLeave(event?: DragEvent) {
      if (attachments && event) return attachments.handleDragLeave(event)
      dispatch({ type: "drag.leave" })
    },
    onDrop(event: DragEvent) {
      dispatch({ type: "drag.leave" })
      if (attachments) {
        event.stopPropagation()
        void attachments.handleDrop(event)
        return
      }
      event.preventDefault()
    },
    attach,
    setFileInput(element: HTMLInputElement) {
      fileInput = element
    },
    addAttachments(files: File[]) {
      return attachments?.addAttachments(files, true, undefined, attachmentFocus())
    },
    acceptPickedFiles(files: File[]) {
      return attachments?.acceptPickedFiles(files, attachmentFocus())
    },
    cancelAttachments() {
      attachments?.cancelPicker()
    },
    setQuery(value: string) {
      const popover = state.popover
      if (popover.type === "history" && popover.query !== value) navigation.setActive(undefined)
      dispatch({ type: "popover.query", value })
      if (popover.type === "history") revealActiveSuggestion()
    },
  }
}

export type ComposerEditorModel = ReturnType<typeof createComposerEditor>

export function shouldHandlePasteAsAttachment(clipboard: DataTransfer | null, readClipboardImage: boolean) {
  if (Array.from(clipboard?.items ?? []).some((item) => item.kind === "file")) return true
  if (Array.from(clipboard?.types ?? []).some((type) => type.startsWith("text/"))) return false
  return readClipboardImage
}
