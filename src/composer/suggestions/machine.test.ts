import { describe, expect, test } from "bun:test"
import type { ComposerHistorySuggestion, ComposerPersistedState, ComposerSuggestion } from "../types"
import { slashSkills } from "./catalog-compact"
import { createComposerInteractionState, selectComposerMode, transitionComposer } from "./machine"

const command: ComposerSuggestion = {
  id: "review",
  kind: "command",
  label: "/review",
}

function persisted(value = ""): ComposerPersistedState {
  return {
    prompt: [{ type: "text", content: value, start: 0, end: value.length }],
    cursor: value.length,
    context: { items: [] },
  }
}

describe("Composer interaction machine", () => {
  test("selecting an allowed slash skill edits the draft without sending or executing a command", () => {
    const [item] = slashSkills([{ id: "approved", name: "Approved" }])
    expect(item).toMatchObject({ label: "/approved", trigger: "approved", kind: "skill" })
    const state = createComposerInteractionState()
    const open = transitionComposer(state, { type: "input.changed", value: "/app" }, persisted("/app"))
    const selected = transitionComposer(open.state, { type: "popover.select", item }, persisted("/app"))
    expect(selected.state.popover.type).toBe("closed")
    expect(selected.commands).toEqual([
      { type: "mention.add", item, range: { start: 0, end: 4 } },
      { type: "focus.editor" },
    ])
  })

  test("opens inline commands only when slash is the entire prompt", () => {
    const state = createComposerInteractionState()
    const open = transitionComposer(state, { type: "input.changed", value: "/re" }, persisted())
    const closed = transitionComposer(state, { type: "input.changed", value: "explain /re" }, persisted())

    expect(open.state.popover).toEqual({ type: "command-inline", query: "re" })
    expect(closed.state.popover).toEqual({ type: "closed" })
  })

  test("completes nested slash command names", () => {
    const open = transitionComposer(
      createComposerInteractionState(),
      { type: "input.changed", value: "/review/" },
      persisted(),
    )
    const item = { ...command, label: "/review/nested" }
    const selected = transitionComposer(open.state, { type: "popover.select", item }, persisted("/review/"))

    expect(open.state.popover).toEqual({ type: "command-inline", query: "review/" })
    expect(selected.commands).toContainEqual({ type: "draft.setText", value: "/review/nested " })
  })

  test("opens context completion at the cursor", () => {
    const value = "alpha @sr omega"
    const input = persisted(value)
    input.cursor = 9

    const result = transitionComposer(
      createComposerInteractionState(),
      { type: "input.changed", value, persist: false },
      input,
    )

    expect(result.state.popover).toEqual({ type: "context", query: "sr" })
  })

  test("only an open context search can continue across title words", () => {
    const closed = createComposerInteractionState()
    const open = transitionComposer(closed, { type: "input.changed", value: "@Design" }, persisted("@Design"))
    const value = "@Design rev"
    const event = { type: "input.changed" as const, value, persist: false }
    expect(transitionComposer(open.state, event, persisted(value)).state.popover).toEqual({
      type: "context",
      query: "Design rev",
    })
    expect(transitionComposer(closed, event, persisted(value)).state.popover).toEqual({ type: "closed" })
  })

  test("deleting the space after a selected session leaves the menu closed", () => {
    const value = "@Design"
    const input = persisted(value)
    input.prompt = [{ type: "session", id: "ses_" + "a".repeat(26), content: value, start: 0, end: value.length }]
    const event = { type: "input.changed" as const, value, persist: false }
    expect(transitionComposer(createComposerInteractionState(), event, input).state.popover).toEqual({ type: "closed" })
  })

  test("enters shell mode from an initial exclamation mark", () => {
    const result = transitionComposer(
      createComposerInteractionState(),
      { type: "input.changed", value: "!", persist: false },
      persisted("!"),
    )

    expect(result.commands).toContainEqual({ type: "draft.setMode", mode: "shell" })
    expect(result.commands).toContainEqual({ type: "draft.setText", value: "" })
  })

  test("keeps disabled triggers as ordinary prompt text", () => {
    const capabilities = { commands: false, context: false, shell: false }

    for (const value of ["!", "/review", "ask @src"]) {
      const result = transitionComposer(
        createComposerInteractionState(),
        { type: "input.changed", value },
        persisted(value),
        capabilities,
      )

      expect(result.commands.some((command) => command.type === "draft.setMode")).toBeFalse()
      expect(result.state.popover).toEqual({ type: "closed" })
      expect(result.commands).toContainEqual({ type: "draft.setText", value })
    }
  })

  test("leaves shell mode with escape", () => {
    const state = createComposerInteractionState()
    const result = transitionComposer(
      state,
      { type: "key.down", key: "Escape", ctrl: false },
      { ...persisted(), mode: "shell" },
    )

    expect(result.commands).toContainEqual({ type: "draft.setMode", mode: "normal" })
    expect(result.handled).toBeTrue()
  })

  test("leaves shell mode with backspace when empty", () => {
    const state = createComposerInteractionState()
    const result = transitionComposer(
      state,
      { type: "key.down", key: "Backspace", ctrl: false, empty: true },
      { ...persisted(), mode: "shell" },
    )

    expect(result.commands).toContainEqual({ type: "draft.setMode", mode: "normal" })
    expect(result.handled).toBeTrue()
  })

  test("closes a popover with ctrl-g before stopping a run", () => {
    const state = {
      ...createComposerInteractionState(),
      popover: { type: "context" as const, query: "" },
    }
    const result = transitionComposer(state, { type: "key.down", key: "g", ctrl: true }, persisted())

    expect(result.state.popover).toEqual({ type: "closed" })
    expect(result.handled).toBeTrue()
  })

  test("opens the searchable command menu for a populated draft", () => {
    const result = transitionComposer(
      createComposerInteractionState(),
      { type: "commands.open" },
      persisted("existing text"),
    )

    expect(result.state.popover).toEqual({ type: "command-menu", query: "" })
    expect(result.state.focus).toBe("command-search")
  })

  test("prepends a menu command and preserves existing text as arguments", () => {
    const open = transitionComposer(
      createComposerInteractionState(),
      { type: "commands.open" },
      persisted("existing text"),
    )
    const selected = transitionComposer(
      open.state,
      { type: "popover.select", item: command },
      persisted("existing text"),
    )

    expect(selected.commands).toContainEqual({ type: "draft.prependText", value: "/review " })
    expect(selected.state.popover).toEqual({ type: "closed" })
  })

  test("stores selected context files as prompt file parts", () => {
    const item: ComposerSuggestion = {
      id: "src/index.ts",
      kind: "file",
      label: "index.ts",
      path: "src/index.ts",
    }
    const state = {
      ...createComposerInteractionState(),
      popover: { type: "context" as const, query: "index" },
    }

    const selected = transitionComposer(state, { type: "popover.select", item }, persisted("@index"))

    expect(selected.commands).toContainEqual({ type: "mention.add", item })
  })
})

function entry(content: string) {
  return { prompt: [{ type: "text" as const, content, start: 0, end: content.length }] }
}

function step(direction: "up" | "down", text = "", cursor = text.length) {
  return {
    type: "history.step" as const,
    direction,
    text,
    cursor,
    entries: [entry("newer"), entry("older")],
    saved: entry(""),
  }
}

describe("compact history transitions", () => {
  test("opens a searchable snapshot alongside arrow recall and cancels with the original caret", () => {
    const initial = createComposerInteractionState()
    const browsing = transitionComposer(initial, step("up"), persisted()).state
    const row: ComposerHistorySuggestion = { id: "history:0", kind: "history", label: "older", history: entry("older") }
    const opened = transitionComposer(browsing, { type: "history.open", items: [row], cursor: 2 }, persisted("newer"))
    expect(opened.state.popover).toEqual({ type: "history", items: [row], query: "", cursor: 2 })
    expect(opened.state.history).toBe(browsing.history)
    expect(opened.commands).toEqual([])
    const filtered = transitionComposer(opened.state, { type: "popover.query", value: "older" }, persisted("newer"))
    expect(filtered.state.popover).toEqual({ type: "history", items: [row], query: "older", cursor: 2 })
    expect(filtered.commands).toEqual([])

    for (const event of [
      { type: "key.down" as const, key: "Escape", ctrl: false },
      { type: "key.down" as const, key: "g", ctrl: true },
    ]) {
      const cancelled = transitionComposer(filtered.state, event, persisted("newer"))
      expect(cancelled.state.popover).toEqual({ type: "closed" })
      expect(cancelled.state.history).toBe(browsing.history)
      expect(cancelled.commands).toEqual([{ type: "focus.editor", cursor: 2 }])
      expect(cancelled.handled).toBeTrue()
    }

    const dismissed = transitionComposer(filtered.state, { type: "history.dismiss" }, persisted("newer"))
    expect(dismissed.state.popover).toEqual({ type: "closed" })
    expect(dismissed.state.history).toBe(browsing.history)
    expect(dismissed.commands).toEqual([])
    expect(transitionComposer(dismissed.state, { type: "popover.select", item: row }, persisted()).state).toBe(
      dismissed.state,
    )

    const selected = transitionComposer(filtered.state, { type: "popover.select", item: row }, persisted("newer"))
    expect(selected.state.history).toEqual({ type: "idle" })
    expect(selected.state.popover).toEqual({ type: "closed" })
    expect(selected.commands).toEqual([{ type: "history.apply", entry: row.history, position: "end" }])

    for (const event of [
      { type: "history.reset" as const },
      { type: "owner.changed" as const },
      { type: "mode.synced" as const, mode: "shell" as const },
      { type: "mode.synced" as const, mode: "normal" as const },
    ]) {
      const reset = transitionComposer(filtered.state, event, persisted())
      expect(reset.state.popover).toEqual({ type: "closed" })
      expect(reset.state.history).toEqual({ type: "idle" })
      expect(reset.commands).toEqual([])
    }
  })

  test("recalls at boundaries and restores the original draft after editing a recalled entry", () => {
    const saved = { ...entry(""), metadata: { model: "original" } }
    const first = transitionComposer(createComposerInteractionState(), { ...step("up"), saved }, persisted())
    expect(first.handled).toBeTrue()
    expect(first.state.history).toEqual({ type: "browsing", index: 0, saved })
    expect(first.commands).toEqual([{ type: "history.apply", entry: entry("newer"), position: "start" }])
    const edited = transitionComposer(first.state, { type: "input.changed", value: "edited" }, persisted("newer"))
    expect(edited.state.history).toBe(first.state.history)
    const older = transitionComposer(edited.state, step("up", "edited", 0), persisted("edited"))
    expect(older.state.history).toEqual({ type: "browsing", index: 1, saved })
    const newer = transitionComposer(older.state, step("down", "older"), persisted("older"))
    expect(newer.commands).toEqual([{ type: "history.apply", entry: entry("newer"), position: "end" }])
    const restored = transitionComposer(newer.state, step("down", "newer"), persisted("newer"))
    expect(restored.state.history).toEqual({ type: "idle" })
    expect(restored.commands).toEqual([{ type: "history.apply", entry: saved, position: "end" }])
    expect(first.state.history).toEqual({ type: "browsing", index: 0, saved })
  })

  test("rejects ineligible arrows, oldest overflow, and missing entries without allocating state", () => {
    const initial = createComposerInteractionState()
    for (const event of [step("down"), step("up", "unsent", 0), { ...step("up"), entries: [] }]) {
      const result = transitionComposer(initial, event, persisted())
      expect(result.state).toBe(initial)
      expect(result.handled).toBeFalse()
      expect(result.commands).toEqual([])
    }
    const first = transitionComposer(initial, step("up"), persisted()).state
    expect(transitionComposer(first, step("up", "newer", 2), persisted()).state).toBe(first)
    const oldest = transitionComposer(first, step("up", "newer", -1), persisted()).state
    expect(transitionComposer(oldest, step("up", "older", 99), persisted()).state).toBe(oldest)
    expect(transitionComposer(oldest, { ...step("down", "older"), entries: [] }, persisted()).state).toBe(oldest)
    const open = transitionComposer(first, { type: "commands.open" }, persisted("newer")).state
    expect(transitionComposer(open, step("up"), persisted()).state).toBe(open)
  })

  test("resets recall on explicit reset, owner replacement and mode changes without restoring the draft", () => {
    const browsing = transitionComposer(createComposerInteractionState(), step("up"), persisted()).state
    for (const event of [
      { type: "history.reset" as const },
      { type: "owner.changed" as const },
      { type: "mode.synced" as const, mode: "shell" as const },
      { type: "mode.synced" as const, mode: "normal" as const },
    ]) {
      const result = transitionComposer(browsing, event, persisted())
      expect(result.state.history).toEqual({ type: "idle" })
      expect(result.commands).toEqual([])
      expect(browsing.history.type).toBe("browsing")
    }
  })

  test("mode selectors and commands use the persisted draft and preserve no-op identity", () => {
    const state = createComposerInteractionState()
    expect(selectComposerMode(persisted())).toBe("normal")
    expect(selectComposerMode({ mode: "shell" })).toBe("shell")
    expect(transitionComposer(state, { type: "mode.normal" }, persisted()).state).toBe(state)
    expect(transitionComposer(state, { type: "mode.shell" }, { ...persisted(), mode: "shell" }).state).toBe(state)
    expect(transitionComposer(state, { type: "mode.shell" }, persisted(), { shell: false }).state).toBe(state)
    const shell = transitionComposer(state, { type: "mode.shell" }, persisted())
    expect(shell.commands).toEqual([{ type: "draft.setMode", mode: "shell" }])
    for (const event of ["history.reset", "popover.close", "drag.leave", "focus.external"] as const) {
      expect(transitionComposer(state, { type: event }, persisted()).state).toBe(state)
    }
  })
})
