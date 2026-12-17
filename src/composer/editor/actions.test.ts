import { describe, expect, test } from "bun:test"
import { createStore } from "solid-js/store"
import { SessionMessage } from "@opencode/schema/session-message"
import { Skill } from "@opencode/schema/skill"
import type { ComposerPersistedState } from "../types"
import { createComposerEditorActions } from "./actions"

const context = { key: "file:src/index.ts", type: "file" as const, path: "src/index.ts" }

function createPromptStore() {
  return createComposerEditorActions(
    createStore<ComposerPersistedState>({
      prompt: [
        { type: "text", content: "old", start: 0, end: 3 },
        {
          type: "image",
          id: "attachment-1",
          filename: "notes.txt",
          mime: "text/plain",
          blob: { id: "a", url: "blob:a" },
        },
      ],
      cursor: 3,
      model: { providerID: "anthropic", modelID: "claude-sonnet", variant: null },
      context: { items: [context] },
    }),
  )
}

describe("Composer store", () => {
  test("accepts an accessor for the backing store", () => {
    const [state, setState] = createStore<ComposerPersistedState>({
      prompt: [{ type: "text", content: "", start: 0, end: 0 }],
      cursor: 0,
      context: { items: [] },
    })
    const prompt = createComposerEditorActions([() => state, setState])

    prompt.setText("accessed")

    expect(prompt.state.prompt).toEqual([{ type: "text", content: "accessed", start: 0, end: 8 }])
    expect(prompt.state.cursor).toBe(8)
  })

  test("updates prompt text and cursor together while preserving attachments", () => {
    const prompt = createPromptStore()

    prompt.setText("updated")

    expect(prompt.state.prompt).toEqual([
      { type: "text", content: "updated", start: 0, end: 7 },
      {
        type: "image",
        id: "attachment-1",
        filename: "notes.txt",
        mime: "text/plain",
        blob: { id: "a", url: "blob:a" },
      },
    ])
    expect(prompt.state.cursor).toBe(7)
  })

  test("inserts text without flattening structured mentions", () => {
    const [state, setState] = createStore<ComposerPersistedState>({
      prompt: [
        { type: "text", content: "A ", start: 0, end: 2 },
        { type: "file", path: "one", content: "@one", start: 2, end: 6 },
        { type: "text", content: " B", start: 6, end: 8 },
      ],
      cursor: 2,
      context: { items: [] },
    })
    const prompt = createComposerEditorActions([state, setState])

    prompt.addText("X\nY")

    expect(prompt.state.prompt).toEqual([
      { type: "text", content: "A X\nY", start: 0, end: 5 },
      { type: "file", path: "one", content: "@one", start: 5, end: 9 },
      { type: "text", content: " B", start: 9, end: 11 },
    ])
    expect(prompt.state.cursor).toBe(5)
  })

  test("mutates mentions, attachments, and context through editor actions", () => {
    const prompt = createPromptStore()

    prompt.addMention({ type: "file", path: "src/app.ts", content: "@src/app.ts", start: 0, end: 0 })
    prompt.removeAttachment("attachment-1")
    prompt.removeContext(context.key)

    expect(prompt.state.context.items).toEqual([])
    expect(prompt.state.prompt).toEqual([
      { type: "text", content: "old", start: 0, end: 3 },
      { type: "file", path: "src/app.ts", content: "@src/app.ts", start: 3, end: 14 },
      { type: "text", content: " ", start: 14, end: 15 },
    ])
    prompt.setPrompt([{ type: "text", content: "old", start: 0, end: 3 }], 3)

    expect(prompt.state.prompt).toEqual([{ type: "text", content: "old", start: 0, end: 3 }])
  })

  test("prepends a slash skill to an attachment-only draft without flattening it", () => {
    const prompt = createPromptStore()
    prompt.setPrompt([{ type: "file", path: "one", content: "@one", start: 0, end: 4 }], 4)
    prompt.addMention(
      {
        type: "skill",
        id: Skill.ID.make("show-me"),
        name: Skill.Name.make("Show Me"),
        content: "/show-me",
        start: 0,
        end: 0,
      },
      { start: 0, end: 0 },
    )
    expect(prompt.state.prompt).toMatchObject([
      { type: "skill", id: "show-me", content: "/show-me", start: 0, end: 8 },
      { type: "text", content: " ", start: 8, end: 9 },
      { type: "file", path: "one", content: "@one", start: 9, end: 13 },
    ])
    expect(prompt.state.cursor).toBe(9)
  })

  test("reports persisted store changes", () => {
    const changes: string[] = []
    const [state, setState] = createStore<ComposerPersistedState>({
      prompt: [{ type: "text", content: "", start: 0, end: 0 }],
      cursor: 0,
      context: { items: [] },
    })
    const prompt = createComposerEditorActions([state, setState], () => changes.push("changed"))

    prompt.setText("hello")
    prompt.setCursor(3)
    prompt.setMode("shell")

    expect(changes).toEqual(["changed", "changed", "changed"])
  })

  test("edits only the keyed quote and clears retry only for a changed comment", () => {
    const changes: string[] = []
    const retry = { id: SessionMessage.ID.make("msg_retry"), fingerprint: "same prompt" }
    const [state, setState] = createStore<ComposerPersistedState>({
      prompt: [{ type: "file", path: "src/index.ts", content: "@src/index.ts", start: 0, end: 13 }],
      cursor: 4,
      retry: { ...retry },
      context: {
        items: [
          { key: "first", type: "quote", text: "Same text", comment: "Keep this" },
          { key: "second", type: "quote", text: "Same text", source: { label: "Terminal", icon: "terminal" } },
          { ...context, comment: "Review comment" },
        ],
      },
    })
    const prompt = createComposerEditorActions([state, setState], () => changes.push("changed"))
    const parts = state.prompt
    const second = state.context.items[1]

    prompt.updateComment("first", " Keep this ")
    prompt.updateComment("second", " ")
    prompt.updateComment("unknown", "Ignore this")
    expect(state.retry).toEqual(retry)
    expect(changes).toEqual([])

    prompt.updateComment("second", "  New comment\nsecond line  ")
    expect(state.context.items).toEqual([
      { key: "first", type: "quote", text: "Same text", comment: "Keep this" },
      {
        key: "second",
        type: "quote",
        text: "Same text",
        source: { label: "Terminal", icon: "terminal" },
        comment: "New comment\nsecond line",
      },
      { key: "file:src/index.ts", type: "file", path: "src/index.ts", comment: "Review comment" },
    ])
    expect(state.context.items[1]).toBe(second)
    expect(state.retry).toBeUndefined()
    expect(state.prompt).toBe(parts)
    expect(state.cursor).toBe(4)

    prompt.updateComment("second", "")
    expect(second.comment).toBeUndefined()
    expect(changes).toEqual(["changed", "changed"])
  })

  test("requires a file comment and edits its text without changing its source", () => {
    const changes: string[] = []
    const retry = { id: SessionMessage.ID.make("msg_retry"), fingerprint: "same prompt" }
    const [state, setState] = createStore<ComposerPersistedState>({
      prompt: [{ type: "text", content: "hello", start: 0, end: 5 }],
      retry: { ...retry },
      context: {
        items: [
          { ...context },
          {
            ...context,
            key: "review-comment",
            comment: "Original",
            origin: "review",
            selection: { startLine: 5, endLine: 6, startChar: 0, endChar: 0 },
            side: "deletions",
            endSide: "additions",
            preview: "before\nafter",
          },
        ],
      },
    })
    const prompt = createComposerEditorActions([state, setState], () => changes.push("changed"))
    const file = state.context.items[1]

    prompt.updateComment(context.key, "Ignore unannotated file")
    prompt.updateComment("review-comment", "  ")
    prompt.updateComment("review-comment", " Original ")
    expect(state.retry).toEqual(retry)
    expect(changes).toEqual([])

    prompt.updateComment("review-comment", " New first line\nNew second line ")
    expect(state.context.items).toEqual([
      { key: "file:src/index.ts", type: "file", path: "src/index.ts" },
      {
        key: "review-comment",
        type: "file",
        path: "src/index.ts",
        comment: "New first line\nNew second line",
        origin: "review",
        selection: { startLine: 5, endLine: 6, startChar: 0, endChar: 0 },
        side: "deletions",
        endSide: "additions",
        preview: "before\nafter",
      },
    ])
    expect(state.context.items[1]).toBe(file)
    expect(state.retry).toBeUndefined()
    expect(changes).toEqual(["changed"])
  })
})
