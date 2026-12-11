import { describe, expect, test } from "bun:test"
import { nexusPromptText, promptFromDraft, promptFromQueuedText } from "./prompt"
import type { PromptDraft } from "./schema"
import { createPromptState } from "./state"

test("queue editing only restores complete explicit UUID tokens and leaves other IDs as text", () => {
  const id = "018f1234-5678-7000-8000-000000000001"
  const prefix = `😀 ${id} /${id} @session:${id}x `
  const token = "@session:" + id
  const prompt = promptFromQueuedText(prefix + token)
  expect(prompt).toEqual([
    { type: "text", content: prefix, start: 0, end: prefix.length },
    { type: "session", id, content: token, start: prefix.length, end: prefix.length + token.length },
  ])
  expect(nexusPromptText(prompt)).toBe(prefix + token)
})

test("a corrupt reference keeps its visible text when restoring and submitting a draft", () => {
  const ref = { type: "session", id: "invalid", content: "@Title", start: 0, end: 6 } as const
  expect(promptFromDraft({ prompt: "@Title", references: [ref], attachments: [] })).toEqual([
    { type: "text", content: "@Title", start: 0, end: 6 },
  ])
  expect(nexusPromptText([ref])).toBe("@Title")
})

describe("promptFromDraft", () => {
  test.each([
    [-1, 4],
    [0.5, 4],
    [0, 4.5],
    [0, 0],
    [0, NaN],
    [0, Infinity],
    [0, 3],
    [1, 5],
  ])("skips invalid draft ranges %s..%s without relocating the mention", (start, end) => {
    expect(
      promptFromDraft({
        prompt: "@one @two",
        attachments: [],
        references: [
          { type: "agent", name: "one", content: "@one", start, end },
          { type: "agent", name: "two", content: "@two", start: 5, end: 9 },
        ],
      }),
    ).toEqual([
      { type: "text", content: "@one ", start: 0, end: 5 },
      { type: "agent", name: "two", content: "@two", start: 5, end: 9 },
    ])
  })

  test("preserves stored order for overlapping draft ties and isolates restored references", () => {
    const draft: PromptDraft = {
      prompt: "@a-b @c",
      attachments: [],
      references: [
        { type: "agent", name: "c", content: "@c", start: 5, end: 7 },
        { type: "agent", name: "a-b", content: "@a-b", start: 0, end: 4 },
        { type: "agent", name: "a", content: "@a", start: 0, end: 2 },
      ],
    }
    const state = createPromptState(draft)
    expect(state.capture()).toEqual({
      prompt: "@a-b @c",
      attachments: [],
      references: [
        { type: "agent", name: "a-b", content: "@a-b", start: 0, end: 4 },
        { type: "agent", name: "c", content: "@c", start: 5, end: 7 },
      ],
    })
    state.store[1]("prompt", 0, { type: "agent", content: "changed" })
    expect(draft.references).toEqual([
      { type: "agent", name: "c", content: "@c", start: 5, end: 7 },
      { type: "agent", name: "a-b", content: "@a-b", start: 0, end: 4 },
      { type: "agent", name: "a", content: "@a", start: 0, end: 2 },
    ])
  })
})
