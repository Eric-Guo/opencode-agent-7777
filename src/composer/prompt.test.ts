import { describe, expect, test } from "bun:test"
import type { SessionInboxUser, SessionMessageUser } from "@opencode/client/promise"
import { Skill } from "@opencode/schema/skill"
import { Schema } from "effect"
import { textWithCards } from "./comment-note"
import {
  draftFromPrompt,
  extractPromptFromMessage,
  extractPromptFromQueued,
  extractQueuedPromptEdit,
  promptFromDraft,
} from "./prompt"
import { buildQueuedPromptEdit } from "./queued-prompt"
import { buildPromptRequest } from "./request"
import { createPromptAdmission } from "./retry"
import { PromptDraft } from "./schema"
import { createPromptState } from "./state"

const sessionID = "ses_0123456789abcdefghijklmnop"
const sessionToken = `@session:${sessionID}`

describe("extractPromptFromMessage", () => {
  test("restores explicit session tokens without interpreting raw, malformed, or already-claimed IDs", () => {
    const path = `${sessionToken}.md`
    const text = `🗂 ${sessionToken} ${sessionID} ${sessionToken}extra ${path}`
    const start = text.indexOf(path)
    const message: SessionMessageUser = {
      id: "msg_session",
      type: "user",
      text,
      files: [
        {
          data: "YQ==",
          mime: "text/plain",
          source: { type: "uri", uri: "file:///repo/guide.md" },
          mention: { start, end: text.length, text: path },
        },
      ],
      time: { created: 1 },
    }
    expect(extractPromptFromMessage(message)).toEqual({
      prompt: text,
      attachments: [],
      references: [
        { type: "session", id: sessionID, content: sessionToken, start: 3, end: 3 + sessionToken.length },
        { type: "file", path: path.slice(1), url: "file:///repo/guide.md", content: path, start, end: text.length },
      ],
    })
  })

  test("restores presentation text and uploaded attachments", () => {
    const message = {
      id: "msg_1",
      type: "user",
      text: "the model prompt",
      metadata: { displayText: "the visible prompt", comments: [] },
      files: [
        {
          data: "AAA",
          mime: "image/png",
          source: { type: "inline" },
          name: "image.png",
        },
      ],
      time: { created: 1 },
    } satisfies SessionMessageUser

    expect(extractPromptFromMessage(message)).toEqual({
      prompt: "the visible prompt",
      attachments: [
        {
          id: "msg_1:file:0",
          filename: "image.png",
          mime: "image/png",
          url: "data:image/png;base64,AAA",
        },
      ],
    })
  })

  test("restores file mentions with their original server URI", () => {
    const message = {
      id: "msg_1",
      type: "user",
      text: "inspect @src/app.ts",
      files: [
        {
          data: "",
          mime: "text/plain",
          source: { type: "uri", uri: "file:///repo/src/app.ts" },
          name: "app.ts",
          mention: { text: "@src/app.ts", start: 8, end: 19 },
        },
      ],
      time: { created: 1 },
    } satisfies SessionMessageUser

    expect(extractPromptFromMessage(message)).toEqual({
      prompt: "inspect @src/app.ts",
      attachments: [],
      references: [
        {
          type: "file",
          path: "src/app.ts",
          url: "file:///repo/src/app.ts",
          content: "@src/app.ts",
          start: 8,
          end: 19,
        },
      ],
    })
  })

  test("restores mixed mentions through draft persistence and resubmission without mutating the message", () => {
    const message: SessionMessageUser = {
      id: "msg_mixed",
      type: "user",
      text: "Ask @explore use @review on @src/a.ts",
      agents: [{ name: "explore", mention: { text: "@explore", start: 4, end: 12 } }],
      skills: [{ id: "plugin/review", name: "Review", mention: { text: "@review", start: 17, end: 24 } }],
      files: [
        {
          name: "a.ts",
          mime: "text/plain",
          data: "Y29kZQ==",
          source: { type: "uri", uri: "file:///repo/src/a.ts?start=2&end=5" },
          mention: { text: "@src/a.ts", start: 28, end: 37 },
        },
      ],
      time: { created: 1 },
    }
    const original = structuredClone(message)
    const restored = extractPromptFromMessage(message)
    const draft = createPromptState(Schema.decodeUnknownSync(PromptDraft)(JSON.parse(JSON.stringify(restored))))
    expect(draft.capture().references).toEqual([
      { type: "agent", name: "explore", content: "@explore", start: 4, end: 12 },
      {
        type: "skill",
        id: Skill.ID.make("plugin/review"),
        name: Skill.Name.make("Review"),
        content: "@review",
        start: 17,
        end: 24,
      },
      {
        type: "file",
        path: "src/a.ts",
        url: "file:///repo/src/a.ts?start=2&end=5",
        content: "@src/a.ts",
        start: 28,
        end: 37,
      },
    ])
    expect(buildPromptRequest(draft.capture())).toEqual({
      text: "Ask @explore use @review on @src/a.ts",
      files: [
        {
          uri: "file:///repo/src/a.ts?start=2&end=5",
          name: "a.ts",
          mention: { text: "@src/a.ts", start: 28, end: 37 },
        },
      ],
      agents: [{ name: "explore", mention: { text: "@explore", start: 4, end: 12 } }],
      skills: [{ id: Skill.ID.make("plugin/review"), mention: { text: "@review", start: 17, end: 24 } }],
    })
    draft.store[1]("prompt", 1, { type: "agent", name: "changed", content: "@changed", start: 4, end: 12 })
    expect(restored.references?.[0]).toEqual({ type: "agent", name: "explore", content: "@explore", start: 4, end: 12 })
    expect(message).toEqual(original)
  })

  test("recovers shifted mentions in visible text and skips context absent from it", () => {
    const message: SessionMessageUser = {
      id: "msg_visible",
      type: "user",
      text: "Notes: @explore then @explore @hidden",
      metadata: { displayText: "@explore then @explore", comments: [] },
      agents: [
        { name: "first", mention: { text: "@explore", start: 7, end: 15 } },
        { name: "second", mention: { text: "@explore", start: 21, end: 29 } },
        { name: "hidden", mention: { text: "@hidden", start: 30, end: 37 } },
        { name: "unmentioned" },
      ],
      time: { created: 1 },
    }
    expect(extractPromptFromMessage(message)).toEqual({
      prompt: "@explore then @explore",
      attachments: [],
      references: [
        { type: "agent", name: "first", content: "@explore", start: 0, end: 8 },
        { type: "agent", name: "second", content: "@explore", start: 14, end: 22 },
      ],
    })
  })

  test.each([
    [-1, 8],
    [0.5, 8],
    [0, 8.5],
    [0, 0],
    [0, NaN],
    [0, Infinity],
  ])("retains plain text for malformed historical mention offsets %s..%s", (start, end) => {
    expect(
      extractPromptFromMessage({
        id: "msg_invalid",
        type: "user",
        text: "@explore",
        agents: [{ name: "explore", mention: { text: "@explore", start, end } }],
        time: { created: 1 },
      }),
    ).toEqual({ prompt: "@explore", attachments: [] })
  })
})

test("queued session mentions round-trip through Undo and Edit without changing compact cards or wire text", () => {
  const displayText = `Discuss ${sessionToken}`
  const card = { type: "quote", text: `Old answer mentions ${sessionToken}` } as const
  const text = textWithCards(displayText, [card])
  const item: SessionInboxUser = {
    id: "msg_session",
    sessionID: "ses_queue",
    type: "user",
    delivery: "queue",
    time: { created: 1 },
    payload: { text, metadata: { displayText, comments: [card] } },
  }
  const undo = extractPromptFromQueued(item)
  const edit = extractQueuedPromptEdit(item)
  const restored: PromptDraft = {
    prompt: displayText,
    attachments: [],
    cards: [card],
    references: [{ type: "session", id: sessionID, content: sessionToken, start: 8, end: displayText.length }],
  }
  expect(undo).toEqual(restored)
  expect(edit?.draft).toEqual(restored)
  expect(buildQueuedPromptEdit(item, edit!, edit!.draft)).toEqual({
    text,
    metadata: { displayText, comments: [card] },
    files: [],
    agents: [],
    skills: [],
  })
})

describe("promptFromDraft", () => {
  test("retains editor titles, ID and offsets through the persisted draft format", () => {
    const part = { type: "session", id: sessionID, content: "@Earlier work", start: 4, end: 17 } as const
    const prompt = [{ type: "text", content: "See ", start: 0, end: 4 } as const, part]
    const draft = draftFromPrompt(prompt)
    const stored = Schema.decodeUnknownSync(Schema.fromJsonString(PromptDraft))(JSON.stringify(draft))
    expect(stored).toEqual({ prompt: "See @Earlier work", references: [part], attachments: [] })
    expect(promptFromDraft(stored)).toEqual(prompt)
    const request = buildPromptRequest(stored)
    expect(request).toEqual({ text: `See ${sessionToken}`, files: [] })

    const payload = { sessionID: "ses_current", ...request, metadata: { agent: "build" } }
    const server = "http://localhost"
    const admission = createPromptAdmission(server, payload)
    const retry = Schema.decodeUnknownSync(PromptDraft)({ ...stored, retry: admission.retry() })
    const restored = createPromptState(retry)
    const replay = createPromptAdmission(
      server,
      { ...payload, ...buildPromptRequest(restored.capture()), metadata: payload.metadata },
      restored.store[0].retry,
    )
    expect(replay.replay).toBe(true)
    expect(replay.input).toEqual(admission.input)
  })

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
