import { useDialog } from "@opencode/ui/context/dialog"
import { ImagePreview } from "@opencode/ui/image-preview"
import { createComponent, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { DEFAULT_MODEL_CONFIG } from "@/providers/models/default-config"
import { useLanguage } from "@/runtime/i18n/language"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { createPersistedBlobReference } from "@/runtime/persistence/drafts"
import { createPlatformAttachments } from "@/runtime/platform/platform-bridge"
import { rune } from "@/runtime/rune/state"
import { createDirectorySdk } from "@/runtime/server/directory-client-compact"
import { isSessionNotFoundError } from "@/runtime/server/errors"
import {
  currentData,
  currentDirectory,
  currentDraft,
  currentLocalAgent,
  currentRuntime,
  state,
} from "@/runtime/server/session-store-compact"
import { createFileSearch } from "@/workspaces/files/model"
import type { ComposerAdapter, ComposerControls, ComposerQueue } from "./adapter"
import { createAttachmentDestination } from "./attachments/destination"
import { createComposerCatalog } from "./catalog-compact"
import { createClientSlashCommands } from "./client-slash-command"
import { modelSlashCommand, useComposerCommands } from "./commands"
import { createComposerEditor, type ComposerEditorModel } from "./editor/interaction"
import { composerHistory } from "./history/store"
import { sessionQueryID } from "./session-match"
import { contextSuggestions, fileSuggestions, sessionSuggestions, slashSkills } from "./suggestions/catalog-compact"

export type ComposerModel = ComposerEditorModel & {
  readonly model: ComposerControls["model"]
  readonly agent: string
  registerModelPicker: (open: () => void) => void
  chooseModel: () => (() => void) | undefined
  disabled: ComposerAdapter["disabled"]
  emptySuggestionLabel: () => string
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
  const host = rune()
  const catalog = createComposerCatalog(
    host
      ? async (directory) => {
          const client = createDirectorySdk(host.server, directory).client
          const result = await client.experimental.skill.forAgent({
            agentID: currentLocalAgent(),
            location: { directory },
          })
          return result.data
        }
      : undefined,
  )
  const location = createMemo(
    () => {
      const server = state.server
      const directory = currentDirectory()
      return server && directory ? { server, directory } : undefined
    },
    undefined,
    { equals: (left, right) => left?.server === right?.server && left?.directory === right?.directory },
  )
  const directorySdk = () => {
    const active = location()
    return active && createDirectorySdk(active.server, active.directory)
  }
  const files = createFileSearch(directorySdk)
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
  if (files) onCleanup(files.clear)
  const slashCommands = createClientSlashCommands({
    commands: createMemo(() => {
      const actions = adapter.commands?.() ?? []
      const model = modelSlashCommand(
        () => (dialog.active ? undefined : chooseModel()),
        adapter.state.scope,
        language.t,
      )
      if (host) return chooseModel() ? [model, ...actions] : actions
      return [...actions, model]
    }),
    catalog: catalog.state,
    draft: adapter.state,
    beforeSelect: (command) => {
      // Restoring a different draft resets recall on its own. Cancellation must retain it.
      if (!command.replacesDraft) controller.resetHistory()
      controller.restoreFocus()
    },
    onError: adapter.onAttachmentError,
    t: language.t,
  })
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
    commands: createMemo(() => {
      const local = slashCommands.suggestions()
      return host ? [...local, ...slashSkills(catalog.state.skills)] : local
    }),
    // In a managed document, selection only inserts text or a mention.
    onSuggestionSelect: host ? undefined : (item) => slashCommands.select(item.id),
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
      if (!active || !files) return []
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
      destination: host
        ? () => ({ upload: host.uploadAudio })
        : () => {
            const active = directorySdk()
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
          const request = slashCommands.submit(adapter.state.current())
          if (!request) return
          controller.resetHistory()
          adapter.submit({
            delivery: (submitOptions?.alternate ? queue?.alternate() : queue?.delivery()) ?? "steer",
            ...request,
          })
        },
        onStop: adapter.interrupt,
      },
    },
  })

  if (host) {
    const slash = createMemo(() => ["command-inline", "command-menu"].includes(controller.state.popover.type))
    createEffect(() => {
      if (!slash()) return
      // Retry on a new opening only. A denial must never start a retry loop.
      untrack(() => {
        const active = location()
        const data = currentData()
        if (active && data && catalog.state.skillStatus === "failed") void catalog.load(data, active.directory)
      })
    })
  }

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
    emptySuggestionLabel: () => {
      const popover = controller.state.popover
      if (popover.type === "command-inline" || popover.type === "command-menu") {
        const reason = slashCommands.unavailable(popover.query)
        if (reason) return reason
      }
      const statuses =
        popover.type === "context"
          ? [
              catalog.state.skillStatus,
              catalog.state.agentStatus,
              controller.fileSearchStatus(),
              controller.sessionSearchStatus(),
            ]
          : host
            ? [catalog.state.skillStatus]
            : [catalog.state.commandStatus]
      if (statuses.includes("loading")) return language.t("common.loading")
      if (statuses.includes("failed")) return language.t("prompt.suggestions.loadFailed")
      return language.t("ui.promptInput.noMatchingItems")
    },
  }
}
