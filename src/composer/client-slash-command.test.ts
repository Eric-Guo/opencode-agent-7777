import { expect, mock, test } from "bun:test"
import { translateSync } from "@/runtime/i18n/language"
import type { CatalogState } from "./catalog-compact"
import { createClientSlashCommands, parseSlashCommand, type ClientSlashCommand } from "./client-slash-command"
import { createPromptState } from "./state"

test("parses commands with namespaces, empty arguments, and multiline arguments", () => {
  expect(parseSlashCommand("/review")).toEqual({ name: "review", input: "" })
  expect(parseSlashCommand("/plugin/review  changes\nwith context  ")).toEqual({
    name: "plugin/review",
    input: "changes\nwith context",
  })
  expect(parseSlashCommand("discuss /review")).toBeUndefined()
})

function fixture() {
  const catalog: Pick<CatalogState, "commands" | "commandStatus"> = { commands: [], commandStatus: "ready" }
  const draft = createPromptState({ prompt: "/compact", attachments: [] })
  const compact = mock(() => {})
  const error = mock((_message: string) => {})
  const command: ClientSlashCommand = {
    id: "session.compact",
    trigger: "compact",
    title: "Compact session",
    whenServerMissing: true,
    onSelect: compact,
  }
  const commands = createClientSlashCommands({
    commands: () => [command],
    catalog,
    draft,
    beforeSelect() {},
    onError: error,
    t: translateSync,
  })
  return { catalog, draft, command, compact, error, commands }
}

test("resolves exact triggers and leaves unknown commands as ordinary prompts", () => {
  const { compact, commands } = fixture()
  for (const text of ["/compacting", "explain /compact", "/review"]) expect(commands.submit(text)).toEqual({})
  expect(compact).not.toHaveBeenCalled()
  expect(commands.submit("  /compact \n")).toBeUndefined()
  expect(compact).toHaveBeenCalledTimes(1)
})

test("waits for server precedence and never turns a failed catalog lookup into a prompt", () => {
  const { catalog, commands, compact, draft, error } = fixture()
  catalog.commandStatus = "loading"
  expect(commands.suggestions()).toEqual([])
  expect(commands.submit("/compact")).toBeUndefined()
  expect(error).not.toHaveBeenCalled()
  catalog.commandStatus = "failed"
  expect(commands.submit("/compact")).toBeUndefined()
  expect(error).toHaveBeenCalledTimes(1)
  catalog.commandStatus = "ready"
  catalog.commands = [{ name: "compact", description: "Server command" }]
  expect(commands.suggestions().map((item) => item.id)).toEqual(["custom.compact"])
  expect(commands.submit("/compact argument")).toEqual({ command: "compact" })
  expect(draft.current()).toBe("/compact")
  expect(compact).not.toHaveBeenCalled()
})

test("rechecks eligibility before either input path can clear the draft", () => {
  const { command, commands, compact, draft, error } = fixture()
  const selected = commands.select(command.id)!
  command.unavailable = () => "Undo pending"
  expect(commands.suggestions()).toEqual([])
  expect(commands.unavailable("comp")).toBeUndefined()
  expect(commands.unavailable("compact")).toBe("Undo pending")
  selected("inline")
  expect(commands.submit("/compact")).toBeUndefined()
  expect(error.mock.calls).toEqual([["Undo pending"], ["Undo pending"]])
  expect(draft.current()).toBe("/compact")
  expect(compact).not.toHaveBeenCalled()
})
