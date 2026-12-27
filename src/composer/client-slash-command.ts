import type { Accessor } from "solid-js"
import type { Language } from "@/runtime/i18n/language"
import type { ComposerSuggestion } from "./types"

export type ClientSlashCommand = {
  trigger: string
  title: string
  description: string
  unavailable: Accessor<string | undefined>
  replacesDraft?: boolean
  onSelect: (source: "inline" | "menu") => void
}

// Nexus has no server command catalog. Unrecognized slash text is ordinary conversation input.
export function createClientSlashCommands(input: {
  commands: Accessor<ClientSlashCommand[]>
  clearText: () => void
  restoreFocus: () => void
  onError: (message: string) => void
  t: Language["t"]
}) {
  const find = (name: string) => input.commands().find((command) => command.trigger === name)
  const run = (command: ClientSlashCommand, source: "inline" | "menu") => {
    const reason = command.unavailable()
    if (reason) return input.onError(reason)
    if (source === "inline" && !command.replacesDraft) input.clearText()
    input.restoreFocus()
    command.onSelect(source)
  }
  return {
    unavailable: (name: string) => find(name)?.unavailable(),
    suggestions(): ComposerSuggestion[] {
      return input
        .commands()
        .filter((command) => !command.unavailable())
        .map(({ trigger, title, description }) => ({
          id: "session." + trigger,
          kind: "command",
          label: "/" + trigger,
          trigger,
          title,
          description,
        }))
    },
    select(item: ComposerSuggestion) {
      const command = item.trigger && find(item.trigger)
      if (command) return (source: "inline" | "menu") => run(command, source)
    },
    submit(text: string) {
      const match = /^\/(\S+)([\s\S]*)$/.exec(text.trim())
      if (!match) return false
      const command = find(match[1])
      if (!command) return false
      if (match[2]) input.onError(input.t("prompt.command.noArguments", { command: "/" + command.trigger }))
      else run(command, "inline")
      return true
    },
  }
}
