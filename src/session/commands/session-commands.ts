import { createMemo, type Accessor } from "solid-js"
import type { ClientSlashCommand } from "@/composer/client-slash-command"
import { prompt } from "@/composer/persistence-singleton"
import { samePromptDraft } from "@/composer/schema"
import { useContextDialog } from "@/context/dialog-compact"
import { createNewSessionController } from "@/new-session/controller-compact"
import { useLanguage } from "@/runtime/i18n/language"
import { currentRuntime, setState, state } from "@/runtime/server/session-store-compact"
import type { SessionRevert } from "@/session/revert"
import { readableError } from "@/shell/errors/readable"
import type { SessionCompactCommand } from "./compact"
import { useDraftConfirmation } from "./draft-confirmation"
import { createSessionExporter } from "./export-session"
import { createSessionActions } from "./session-actions"

type SessionCommandInput = {
  compact: SessionCompactCommand
  openFork?: VoidFunction
  revert: SessionRevert
  disabled: Accessor<boolean>
  preparingAttachments: Accessor<boolean>
  restoreFocusIfLost: VoidFunction
}

// The embedded session supplies local actions directly to its composer instead of a host command provider.
export function createSessionCommands() {
  const language = useLanguage()
  const exporter = createSessionExporter(language)
  const context = useContextDialog(exporter)
  const actions = createSessionActions()
  const newSession = createNewSessionController()
  const hasSession = createMemo(() => !!state.session)
  const replace = useDraftCommand()

  function commands(input: SessionCommandInput): ClientSlashCommand[] {
    const list: ClientSlashCommand[] = []
    if (hasSession()) {
      list.push(
        {
          id: "session.export",
          trigger: "export",
          title: language.t("command.session.export"),
          description: language.t("command.session.export.description"),
          onSelect: () => void exporter.export(),
        },
        {
          id: "session.context",
          trigger: "context",
          title: language.t("usage.view"),
          description: language.t("command.session.context.description"),
          onSelect: () => {
            const runtime = currentRuntime()
            // Let the command menu restore the editor before the dialog captures its return focus.
            requestAnimationFrame(() => {
              if (runtime && currentRuntime() === runtime) context.open()
            })
          },
        },
      )
      if (input.openFork)
        list.push({
          id: "session.fork",
          trigger: "fork",
          title: language.t("command.session.fork"),
          description: language.t("command.session.fork.description"),
          whenServerMissing: true,
          onSelect: input.openFork,
        })
    }
    list.push({
      id: "session.compact",
      trigger: "compact",
      title: language.t("command.session.compact"),
      description: language.t("command.session.compact.description"),
      whenServerMissing: true,
      unavailable: input.compact.unavailable,
      onSelect: input.compact.run,
    })

    list.push(
      replace(input, "new", () => !newSession.disabled() && !newSession.pending(), newSession.create),
      replace(input, "undo", input.revert.canUndo, input.revert.undo),
      replace(input, "redo", input.revert.canRedo, input.revert.redo),
    )
    return list
  }

  return { commands, newSession, context, exporter, actions }
}

// An inline trigger owns only its text. A menu action or any attached context needs explicit approval.
function useDraftCommand() {
  const language = useLanguage()
  const confirm = useDraftConfirmation()

  return (
    input: SessionCommandInput,
    trigger: "new" | "undo" | "redo",
    available: Accessor<boolean>,
    run: () => void | Promise<void>,
  ): ClientSlashCommand => {
    const title = trigger === "new" ? "session.new" : (`command.session.${trigger}` as const)
    const unavailable = () => {
      if (!currentRuntime() || state.session?.parentID || state.recentSessionSwitchingID || input.disabled())
        return language.t("error.sessionNotReady")
      if (!available()) return language.t("session.command.unavailable", { command: "/" + trigger })
    }

    return {
      id: "session." + trigger,
      trigger,
      title: language.t(title),
      description: language.t(trigger === "new" ? title : `command.session.${trigger}.description`),
      whenServerMissing: true,
      replacesDraft: true,
      unavailable,
      async onSelect(source) {
        const runtime = currentRuntime()
        if (!runtime) return
        const scope = prompt.scope()
        const current = () => runtime.alive() && currentRuntime() === runtime && prompt.scope() === scope
        const draft = prompt.capture()
        if (source === "menu" || draft.attachments.length || draft.cards?.length || draft.references?.length) {
          // The editor must regain focus before the dialog captures its return target.
          await new Promise(requestAnimationFrame)
          if (!current() || unavailable()) return
          try {
            const approved = await confirm(
              { title, description: "session.command.replace", action: title },
              runtime.signal,
            )
            if (!approved || !current() || !samePromptDraft(draft, prompt.capture())) return
          } catch (error) {
            if (current()) setState("error", readableError(error))
            return
          }
        }
        const reason = unavailable()
        if (reason || input.preparingAttachments())
          return setState("error", reason ?? language.t("prompt.attachments.preparing"))
        // A managed document parks the outgoing session's draft, including any attachments.
        if (trigger === "new" && source === "inline") prompt.set("")
        await run()
        // A history write temporarily disables the editor, which can leave focus on the body.
        if (runtime.alive() && currentRuntime() === runtime && !input.disabled()) input.restoreFocusIfLost()
      },
    }
  }
}
