import type { Accessor } from "solid-js"
import type { Language } from "@/runtime/i18n/language"
import type { CatalogState } from "./catalog-compact"
import type { PromptState } from "./state"
import { commandSuggestion, commandSuggestions } from "./suggestions/catalog-compact"

export type ClientSlashCommand = {
  id: string
  trigger: string
  title: string
  description?: string
  /** Deployments may already provide this trigger as a server command with arguments. */
  whenServerMissing?: boolean
  /** Hide unavailable commands, but keep a typed invocation out of the prompt transport. */
  unavailable?: Accessor<string | undefined>
  /** Keep the draft intact until the action confirms and performs the replacement. */
  replacesDraft?: boolean
  onSelect: (source: "inline" | "menu") => void
}

export function parseSlashCommand(text: string) {
  if (!text.startsWith("/")) return
  const separator = text.search(/\s/)
  const name = text.slice(1, separator === -1 ? undefined : separator)
  return { name, input: separator === -1 ? "" : text.slice(separator).trim() }
}

type CommandCatalog = Pick<CatalogState, "commands" | "commandStatus">

export function createClientSlashCommands(input: {
  commands: Accessor<ClientSlashCommand[]>
  catalog: CommandCatalog
  draft: PromptState
  beforeSelect: (command: ClientSlashCommand) => void
  onError: (message: string) => void
  t: Language["t"]
}) {
  const server = (name: string) => input.catalog.commands.find((item) => item.name === name)
  const local = (command: ClientSlashCommand) =>
    !command.whenServerMissing || (input.catalog.commandStatus === "ready" && !server(command.trigger))
  const byTrigger = (name: string) => input.commands().find((item) => item.trigger === name)

  const run = (command: ClientSlashCommand, source: "inline" | "menu") => {
    const reason = command.unavailable?.()
    if (reason) return input.onError(reason)
    // An inline trigger replaces the editor's text. The separate command menu owns no draft content.
    if (source === "inline" && !command.replacesDraft) input.draft.set("")
    input.beforeSelect(command)
    command.onSelect(source)
  }

  return {
    unavailable(name: string) {
      const command = byTrigger(name)
      if (command && local(command)) return command.unavailable?.()
    },
    suggestions() {
      const available = input.commands().filter((command) => local(command) && !command.unavailable?.())
      return commandSuggestions(input.catalog.commands, available.map(commandSuggestion))
    },
    select(id: string) {
      const command = input.commands().find((item) => item.id === id)
      if (!command) return
      return (source: "inline" | "menu") => {
        if (local(command)) run(command, source)
      }
    },
    /** Only return a request when the composer should submit a prompt or a server command. */
    submit(text: string): { command?: string } | undefined {
      const parsed = parseSlashCommand(text.trim())
      if (!parsed) return {}
      const command = byTrigger(parsed.name)
      if (command && local(command)) {
        if (parsed.input) input.onError(input.t("prompt.command.noArguments", { command: `/${parsed.name}` }))
        else run(command, "inline")
        return
      }
      if (input.catalog.commandStatus === "loading") return
      const match = server(parsed.name)
      if (match) return { command: match.name }
      if (command?.whenServerMissing) {
        input.onError(input.t("prompt.suggestions.loadFailed"))
        return
      }
      return {}
    },
  }
}
