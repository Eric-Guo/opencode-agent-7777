import { showToast } from "@opencode/ui/toast"
import { createMemo, createSignal, onCleanup, type Accessor } from "solid-js"
import { createClientSlashCommands, type ClientSlashCommand } from "@/composer/client-slash-command"
import { draftFromPrompt } from "@/composer/prompt"
import { samePromptDraft } from "@/composer/schema"
import type { ConversationTarget } from "@/nexus/chat"
import type { ChatController } from "@/nexus/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { readableError } from "@/shell/errors/readable"
import type { createSessionFork } from "../fork"
import { createSessionRevert } from "../revert"
import type { createSessionCompactor } from "./compact"
import { useDraftConfirmation } from "./draft-confirmation"
import type { createSessionExporter } from "./export-session"

export function createSessionCommands(input: {
  chat: ChatController
  owner: Accessor<ConversationTarget | undefined>
  fork: ReturnType<typeof createSessionFork>
  exporter: ReturnType<typeof createSessionExporter>
  compact: ReturnType<typeof createSessionCompactor>
  restoreFocus: VoidFunction
  restoreFocusIfLost: VoidFunction
}) {
  const { chat, exporter, compact } = input
  const s = chat.s
  const language = useLanguage()
  const confirm = useDraftConfirmation()
  const revert = createSessionRevert(chat, input.fork, select)
  const [chooseModel, setChooseModel] = createSignal<VoidFunction>()
  const lifetime = createMemo(() => {
    if (!input.owner() || !chat.writable()) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    return controller.signal
  })
  const unavailable = (command: string) => language.t("session.command.unavailable", { command: "/" + command })
  async function select(id: string) {
    // The composer is temporarily non-editable until the new selection's first snapshot arrives.
    const ready = chat.select(id)
    const selection = chat.selectionSignal()
    await ready
    if (!selection.aborted && lifetime()) input.restoreFocusIfLost()
  }
  const capture = () => draftFromPrompt(chat.draft[0].prompt)
  function replace(trigger: "new" | "undo" | "redo", available: Accessor<boolean>): ClientSlashCommand {
    const title = trigger === "new" ? "session.new" : (`command.session.${trigger}` as const)
    const reason = () => {
      if (!lifetime() || s.sending || s.prepared) return unavailable(trigger)
      if (available()) return
      if (trigger === "undo" && s.id && revert.parked()) return language.t("session.undo.parked")
      return unavailable(trigger)
    }
    return {
      trigger,
      title: language.t(title),
      description: language.t(trigger === "new" ? title : `command.session.${trigger}.description`),
      unavailable: reason,
      replacesDraft: true,
      async onSelect(source) {
        const active = lifetime()
        if (!active) return
        const signal = AbortSignal.any([active, chat.selectionSignal()])
        const draft = capture()
        const cards = JSON.stringify(s.cards)
        const point = trigger === "undo" ? revert.target() : undefined
        const current = () =>
          !signal.aborted &&
          (!point || point === revert.target()) &&
          samePromptDraft(draft, capture()) &&
          cards === JSON.stringify(s.cards)
        const inline = source === "inline"
        if ((!inline && chat.hasDraft()) || s.cards.length || draft.attachments.length || draft.references?.length) {
          // Let the command menu return focus before the dialog captures it.
          await new Promise(requestAnimationFrame)
          if (!current() || reason()) return
          try {
            if (!(await confirm({ title, description: "session.command.replace", action: title }, signal))) return
          } catch (error) {
            if (!signal.aborted) showToast({ variant: "error", title: readableError(error) })
            return
          }
        }
        if (!current() || reason()) return
        if (trigger === "new") {
          if (!s.id) chat.restorePrompt("")
          else if (inline) chat.edit("")
          void select("")
        } else if (trigger === "undo") {
          await revert.undo(inline, current)
        } else {
          revert.redo()
        }
      },
    }
  }

  const slash = createClientSlashCommands({
    commands: () => [
      {
        trigger: "export",
        title: language.t("command.session.export"),
        description: language.t("command.session.export.description"),
        unavailable: () => (exporter.available() ? undefined : language.t("toast.session.export.noSession")),
        onSelect: () => void exporter.run(),
      },
      {
        trigger: "compact",
        title: language.t("command.session.compact"),
        description: language.t("command.session.compact.description"),
        unavailable: compact.unavailable,
        onSelect: compact.run,
      },
      replace("new", () => true),
      replace("undo", revert.canUndo),
      replace("redo", revert.canRedo),
      {
        trigger: "model",
        title: language.t("dialog.model.select.title"),
        description: language.t("dialog.model.select.title"),
        unavailable: () => (chooseModel() && lifetime() ? undefined : unavailable("model")),
        onSelect() {
          const owner = lifetime()
          const choose = chooseModel()
          requestAnimationFrame(() => {
            if (owner && !owner.aborted && choose === chooseModel()) choose?.()
          })
        },
      },
    ],
    clearText: () => chat.edit(""),
    restoreFocus: input.restoreFocus,
    onError: (title) => showToast({ title }),
    t: language.t,
  })
  return { ...slash, bindModel: (choose?: VoidFunction) => setChooseModel(() => choose) }
}
