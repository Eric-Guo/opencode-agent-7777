import { useDialog } from "@opencode/ui/context/dialog"
import { ImagePreview } from "@opencode/ui/image-preview"
import { createComponent, createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { DEFAULT_MODEL_CONFIG } from "@/providers/models/default-config"
import { useLanguage } from "@/runtime/i18n/language"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { createPersistedBlobReference } from "@/runtime/persistence/drafts"
import { createPlatformAttachments } from "@/runtime/platform/platform-bridge"
import { createDirectorySdk } from "@/runtime/server/directory-client-compact"
import { isSessionNotFoundError } from "@/runtime/server/errors"
import {
  currentData,
  currentDirectory,
  currentDraft,
  currentRuntime,
  state,
} from "@/runtime/server/session-store-compact"
import { createFileSearch } from "@/workspaces/files/model"
import type { ComposerAdapter, ComposerControls, ComposerQueue } from "./adapter"
import { createAttachmentDestination } from "./attachments/destination"
import { createComposerCatalog } from "./catalog-compact"
import { createClientSlashCommands, parseSlashCommand } from "./client-slash-command"
import { useComposerCommands } from "./commands"
import { createComposerEditor, type ComposerEditorModel } from "./editor/interaction"
import { composerHistory } from "./history/store"
import { sessionQueryID } from "./session-match"
import {
  commandSuggestions,
  contextSuggestions,
  fileSuggestions,
  sessionSuggestions,
} from "./suggestions/catalog-compact"

export type ComposerModel = ComposerEditorModel & {
  readonly model: ComposerControls["model"]
  readonly agent: string
  registerModelPicker: (open: () => void) => void
  chooseModel: () => (() => void) | undefined
  disabled: ComposerAdapter["disabled"]
  suggestionStatus: () => "loading" | "ready" | "failed"
}

export function createComposerModel(adapter: ComposerAdapter, options?: { queue?: ComposerQueue }): ComposerModel {
  const language = useLanguage()
  const dialog = useDialog()
  const [openPicker, setOpenPicker] = createSignal<() => void>()
  const chooseModel = createMemo(() => {
    const { status, selection } = adapter.controls().model
    if (adapter.disabled() || status !== "ready") return
    if (!DEFAULT_MODEL_CONFIG.manageModels && !selection.list().some(selection.visible)) return
    return openPicker()
  })
  const platform = createPlatformAttachments()
  const catalog = createComposerCatalog()
  const location = createMemo(
    () => {
      const server = state.server
      const directory = currentDirectory()
      return server && directory ? { server, directory } : undefined
    },
    undefined,
    { equals: (left, right) => left?.server === right?.server && left?.directory === right?.directory },
  )
  const files = createFileSearch(() => {
    const active = location()
    return active
      ? { client: createDirectorySdk(active.server, active.directory).client, directory: active.directory }
      : undefined
  })
  const searchSource = createMemo(() => ({ location: location(), data: currentData() }))
  createEffect(() => {
    const active = location()
    const data = currentData()
    if (!active || !data) {
      catalog.clear()
      return
    }
    void catalog.load(data, active.directory)
  })
  onCleanup(files.clear)
  const clientCommands = createMemo(() => adapter.commands?.() ?? [])
  const localCommands = createClientSlashCommands({
    commands: () =>
      clientCommands().filter(
        (command) =>
          !command.whenServerMissing ||
          (catalog.state.commandStatus === "ready" &&
            !catalog.state.commands.some((server) => server.name === command.trigger)),
      ),
    draft: adapter.state,
    beforeSelect: () => {
      controller.resetHistory()
      controller.restoreFocus()
    },
    onArguments: (command) => adapter.onAttachmentError(language.t("prompt.command.noArguments", { command })),
  })
  const slashCommands = createMemo(() => commandSuggestions(catalog.state.commands, localCommands.suggestions()))
  const context = createMemo(() => contextSuggestions(catalog.state.skills, catalog.state.agents))
  const commands = useComposerCommands({
    model: () => adapter.controls().model.selection,
    disabled: () => adapter.disabled() || adapter.controls().model.status !== "ready" || !!dialog.active,
    isMac: usesMacShortcuts(),
  })
  const controller = createComposerEditor({
    store: adapter.state.store,
    identity: adapter.identity,
    scope: adapter.state.scope,
    onChange: adapter.state.persist,
    history: {
      ...composerHistory,
      capture: () => adapter.state.capture().cards,
      restore: adapter.state.restoreCards,
    },
    capabilities: {
      get commands() {
        return !options?.queue?.editing?.()
      },
      context: true,
      shell: false,
    },
    commands: slashCommands,
    onSuggestionSelect: (item) => {
      if (adapter.disabled()) return
      return localCommands.select(item.id)
    },
    context,
    searchSource,
    sessions: {
      async search(word, signal) {
        const owner = currentRuntime() ?? currentDraft()
        const directory = currentDirectory()
        if (!owner || !directory) return []
        const options = { signal: AbortSignal.any([signal, owner.signal]) }
        const sessionID = sessionQueryID(word)
        if (sessionID) {
          if (sessionID === state.session?.id) return []
          try {
            const session = await owner.api.session.get({ sessionID }, options)
            return session.id === sessionID ? [session] : []
          } catch (error) {
            if (isSessionNotFoundError(error, sessionID)) return []
            throw error
          }
        }
        const page = await owner.api.session.list(
          { directory, parentID: null, archived: false, search: word, limit: 50 },
          options,
        )
        return page.data
      },
      suggestions(query, results) {
        const directory = currentDirectory()
        if (!directory) return []
        return sessionSuggestions(query, [...results, ...state.recentSessions], {
          directory,
          sessionID: state.session?.id,
          locale: language.intl(),
        })
      },
    },
    searchContextFiles: async (query, signal) => {
      const active = location()
      if (!active) return []
      const paths = await files.searchFilesAndDirectories(query, signal)
      signal?.throwIfAborted()
      if (files.state.status === "failed") throw new Error("File search failed")
      return fileSuggestions(paths, active.directory)
    },
    openAttachment: (attachment) => {
      // Compact attachments include PDFs/text under the same part type; only images have a preview.
      if (!attachment.mime.startsWith("image/")) return
      const { url: src } = attachment.blob
      const alt = attachment.filename
      void dialog.show(() => createComponent(ImagePreview, { src, alt }))
    },
    attachments: {
      scope: adapter.state.scope,
      dropTarget: () => document.getElementById("oc-agent") ?? undefined,
      directory: () => currentDirectory() ?? "",
      destination: () => {
        const active = location()
        return active ? createAttachmentDestination(active) : undefined
      },
      isDialogActive: () => adapter.disabled() || !!dialog.active,
      warn: () => adapter.onAttachmentError(language.t("prompt.unsupportedFiles")),
      duplicate: () => adapter.onAttachmentError(language.t("prompt.attachmentDuplicate")),
      onError: (error) => adapter.onAttachmentError(error instanceof Error ? error.message : String(error)),
      readClipboardImage: platform.readClipboardImage,
      getPathForFile: platform.getPathForFile,
      store: createPersistedBlobReference,
    },
    view: {
      placeholder: adapter.placeholder,
      variant: {
        options: () =>
          adapter.controls().model.status === "ready"
            ? [
                { id: "default", label: language.t("model.variant.default") },
                ...adapter
                  .controls()
                  .model.selection.variant.list()
                  .map((value) => ({ id: value, label: value })),
              ]
            : [],
        current: () => adapter.controls().model.selection.variant.current() ?? "default",
        onSelect: (value) => {
          if (adapter.disabled() || adapter.controls().model.status !== "ready") return
          adapter.controls().model.selection.variant.set(value === "default" ? undefined : value)
        },
        keybind: () => commands.variantKeybind,
      },
      submit: {
        available: () => !adapter.disabled(),
        enabled: () => !adapter.submitting(),
        stopping: () => adapter.working() && !options?.queue?.editing?.() && !adapter.state.dirty(),
        working: adapter.working,
        queue: options?.queue,
        onSubmit: (submitOptions) => {
          const queue = options?.queue
          if (queue?.editing?.() && queue.confirmEdit) {
            queue.confirmEdit(submitOptions?.alternate ? "steer" : "queue")
            return
          }
          if (!adapter.state.dirty()) {
            if (adapter.working()) adapter.interrupt()
            return
          }
          const parsed = parseSlashCommand(adapter.state.current().trim())
          if (localCommands.submit(adapter.state.current())) return
          const command = catalog.state.commands.find((item) => item.name === parsed?.name)?.name
          if (parsed && catalog.state.commandStatus === "loading") return
          if (
            !command &&
            catalog.state.commandStatus === "failed" &&
            clientCommands().some((item) => item.whenServerMissing && item.trigger === parsed?.name)
          ) {
            adapter.onAttachmentError(language.t("prompt.suggestions.loadFailed"))
            return
          }
          controller.resetHistory()
          adapter.submit({
            delivery: (submitOptions?.alternate ? queue?.alternate() : queue?.delivery()) ?? "steer",
            ...(command ? { command } : {}),
          })
        },
        onStop: adapter.interrupt,
      },
    },
  })

  createEffect(() => {
    if (adapter.disabled() || dialog.active) controller.onDragLeave()
  })

  return {
    ...controller,
    chooseModel,
    registerModelPicker(open) {
      setOpenPicker(() => open)
      onCleanup(() => setOpenPicker(undefined))
    },
    onKeyDown: (event) => commands.onKeyDown(event) || controller.onKeyDown(event),
    get model() {
      return adapter.controls().model
    },
    get agent() {
      return adapter.controls().agent
    },
    disabled: adapter.disabled,
    suggestionStatus: () => {
      const popover = controller.state.popover
      if (popover.type === "history") return "ready"
      if (popover.type !== "context") return catalog.state.commandStatus
      const statuses = [
        catalog.state.skillStatus,
        catalog.state.agentStatus,
        controller.fileSearchStatus(),
        controller.sessionSearchStatus(),
      ]
      if (statuses.includes("loading")) return "loading"
      return statuses.includes("failed") ? "failed" : "ready"
    },
  }
}
