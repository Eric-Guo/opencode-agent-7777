import { describe, expect, test } from "bun:test"
import type { SessionInboxUser } from "@opencode/client/promise"
import { Skill } from "@opencode/schema/skill"
import { Schema } from "effect"
import { fileUrl } from "@/workspaces/files/path"
import { buildPromptRequest } from "./request"
import { createPromptState } from "./state"
import { createComposerEditorActions } from "./editor/actions"
import { PromptDraft } from "./schema"
import { textWithCards } from "./comment-note"
import { extractQueuedPromptEdit } from "./prompt"
import { buildQueuedPromptEdit, copyQueuedPrompt } from "./queued-prompt"

describe("buildPromptRequest", () => {
  test.each([undefined, "review"])(
    "serializes session mentions before trimming command %s and moves later ranges",
    (command) => {
      const first = "ses_0123456789abcdefghijklmnop"
      const second = "ses_9876543210zyxwvutsrqponmlk"
      const title = "@Same title"
      const prefix = command ? "  /review \n " : "  "
      const prompt = `${prefix}🗂 ${title} @guide.md ${title} @explore @skill ${title}  `
      const range = (content: string, start = prompt.indexOf(content)) => ({
        content,
        start,
        end: start + content.length,
      })
      const card = { type: "quote", text: "Earlier answer" } as const
      const request = buildPromptRequest({
        prompt,
        attachments: [],
        references: [
          { type: "session", id: second, ...range(title, prompt.indexOf(title, prompt.indexOf(title) + 1)) },
          { type: "agent", name: "explore", ...range("@explore") },
          { type: "session", id: first, ...range(title) },
          { type: "file", path: "guide.md", url: "file:///repo/guide.md", ...range("@guide.md") },
          { type: "skill", id: Skill.ID.make("skill"), name: Skill.Name.make("Skill"), ...range("@skill") },
        ],
        cards: [card],
        command,
      })
      const wire = `🗂 @session:${first} @guide.md @session:${second} @explore @skill ${title}`
      const mention = (text: string) => ({ text, start: wire.indexOf(text), end: wire.indexOf(text) + text.length })
      expect(request).toEqual({
        text: command ? wire : textWithCards(wire, [card]),
        ...(!command && { metadata: { displayText: wire, comments: [card] } }),
        files: [{ uri: "file:///repo/guide.md", name: "guide.md", mention: mention("@guide.md") }],
        agents: [{ name: "explore", mention: mention("@explore") }],
        skills: [{ id: Skill.ID.make("skill"), mention: mention("@skill") }],
      })
    },
  )

  test("keeps typed IDs, invalid session references, and ranges claimed by existing mentions as written", () => {
    const id = "ses_0123456789abcdefghijklmnop"
    const prompt = `@invalid @stale @guide.md ${id}`
    expect(
      buildPromptRequest({
        prompt,
        attachments: [],
        references: [
          { type: "session", id: "ses_invalid", content: "@invalid", start: 0, end: 8 },
          { type: "session", id, content: "@past", start: 9, end: 15 },
          { type: "session", id, content: "@guide", start: 16, end: 22 },
          { type: "file", path: "guide.md", url: "file:///repo/guide.md", content: "@guide.md", start: 16, end: 25 },
        ],
      }),
    ).toEqual({
      text: prompt,
      files: [{ uri: "file:///repo/guide.md", name: "guide.md", mention: { text: "@guide.md", start: 16, end: 25 } }],
    })
  })

  test.each([undefined, "review"])(
    "agent mentions survive editor insertion, reload, and command %s trimming",
    (command) => {
      const prefix = command ? "  /review Ask " : "  Ask "
      const state = createPromptState({ prompt: `${prefix}@exp`, attachments: [] })
      const editor = createComposerEditorActions(state.store)
      editor.addMention({ type: "agent", name: "explore", content: "@explore", start: 0, end: 0 })
      const saved = Schema.decodeUnknownSync(Schema.fromJsonString(PromptDraft))(JSON.stringify(state.capture()))
      const restored = createPromptState(saved)
      expect(restored.store[0].prompt).toContainEqual({
        type: "agent",
        name: "explore",
        content: "@explore",
        start: prefix.length,
        end: prefix.length + 8,
      })
      expect(buildPromptRequest({ ...restored.capture(), command })).toEqual({
        text: "Ask @explore",
        files: [],
        agents: [{ name: "explore", mention: { text: "@explore", start: 4, end: 12 } }],
      })
    },
  )
  test.each([undefined, "review"])("selected files survive draft reload and command %s offset trimming", (command) => {
    const prefix = command ? "  /review Read " : "  Read "
    const state = createPromptState({ prompt: `${prefix}@read`, attachments: [] })
    const editor = createComposerEditorActions(state.store)
    editor.addMention({
      type: "file",
      path: "docs/read me.md",
      url: fileUrl("/workspace", "docs/read me.md"),
      content: "@docs/read me.md",
      start: 0,
      end: 0,
    })
    const saved = Schema.decodeUnknownSync(Schema.fromJsonString(PromptDraft))(JSON.stringify(state.capture()))
    const restored = createPromptState(saved)
    expect(buildPromptRequest({ ...restored.capture(), command })).toEqual({
      text: "Read @docs/read me.md",
      files: [
        {
          uri: "file:///workspace/docs/read%20me.md",
          name: "read me.md",
          mention: { text: "@docs/read me.md", start: 5, end: 21 },
        },
      ],
    })
  })
  test.each([undefined, "review"])(
    "keeps skill mention offsets correct after trimming and removing command %s",
    (command) => {
      const prefix = command ? "  /review \n " : "  "
      expect(
        buildPromptRequest({
          prompt: `${prefix}Use @plugin/review here  `,
          attachments: [],
          command,
          references: [
            {
              type: "skill",
              id: Skill.ID.make("plugin/review"),
              name: Skill.Name.make("Review"),
              content: "@plugin/review",
              start: prefix.length + 4,
              end: prefix.length + 18,
            },
          ],
        }),
      ).toEqual({
        text: "Use @plugin/review here",
        files: [],
        skills: [{ id: Skill.ID.make("plugin/review"), mention: { text: "@plugin/review", start: 4, end: 18 } }],
      })
    },
  )
  test.each(["docs/", "docs\\"])("directory mentions keep their name with a trailing separator: %s", (path) => {
    const content = `@${path}`
    expect(
      buildPromptRequest({
        prompt: content,
        attachments: [],
        references: [{ type: "file", path, url: fileUrl("/workspace", path), content, start: 0, end: content.length }],
      }).files,
    ).toEqual([
      { uri: "file:///workspace/docs/", name: "docs", mention: { text: content, start: 0, end: content.length } },
    ])
  })
  test("trims text and preserves attachment order", () => {
    expect(
      buildPromptRequest({
        prompt: "  inspect these files  ",
        attachments: [
          { id: "one", filename: "one.txt", mime: "text/plain", url: "data:text/plain;base64,b25l" },
          { id: "two", filename: "two.txt", mime: "text/plain", url: "data:text/plain;base64,dHdv" },
        ],
      }),
    ).toEqual({
      text: "inspect these files",
      files: [
        { uri: "data:text/plain;base64,b25l", name: "one.txt" },
        { uri: "data:text/plain;base64,dHdv", name: "two.txt" },
      ],
    })
  })

  test("uses the source path when the attachment came from the desktop", () => {
    const request = buildPromptRequest({
      prompt: "inspect this",
      attachments: [
        {
          id: "external",
          filename: "settings.json",
          sourcePath: "C:\\Users\\Luke\\settings.json",
          mime: "application/json",
          url: "data:application/json;base64,e30=",
        },
      ],
    })

    expect(request.files[0]?.name).toBe("C:\\Users\\Luke\\settings.json")
  })
})

test("queue edits rebuild mentions and compact cards while retaining stored attachment bytes and metadata", () => {
  const display = "@guide.md @explore @review @remove.md"
  const quote = { type: "quote", text: "Earlier answer", comment: "Does this apply?" } as const
  const review = {
    type: "file",
    path: "guide.md",
    side: "additions",
    preview: "Changed line",
    comment: "Check this",
  } as const
  const source = { type: "uri", uri: "file:///repo/guide.md" } as const
  const inline = { type: "inline" } as const
  const mention = (text: string) => ({ text, start: display.indexOf(text), end: display.indexOf(text) + text.length })
  const item: SessionInboxUser = {
    id: "msg_queued",
    sessionID: "ses_queue",
    type: "user",
    delivery: "queue",
    time: { created: 1 },
    payload: {
      text: textWithCards(display, [quote, review]),
      metadata: { displayText: display, comments: [quote, review], model: { modelID: "custom" } },
      files: [
        {
          source,
          data: "YQ==",
          mime: "text/plain",
          name: "guide.md",
          description: "Stored range",
          mention: mention("@guide.md"),
        },
        { source: inline, data: "Yg==", mime: "text/plain", name: "remove.md", mention: mention("@remove.md") },
        { source: inline, data: "AAEC", mime: "application/octet-stream", name: "bytes.bin" },
      ],
      agents: [{ name: "explore", mention: mention("@explore") }],
      skills: [{ id: "review", name: "Review", mention: mention("@review") }],
    },
  }
  const before = structuredClone(item)
  const edit = extractQueuedPromptEdit(item)!
  expect(edit.draft.prompt).toBe(display)
  expect(edit.draft.cards).toEqual([quote, review])
  const request = buildQueuedPromptEdit(item, edit, {
    ...edit.draft,
    prompt: "  Ask @guide.md @explore @review",
    references: edit.draft.references!.slice(0, 3).map((reference) => ({
      ...reference,
      start: reference.start + 6,
      end: reference.end + 6,
    })),
    cards: [review],
  })
  expect(request).toEqual({
    text: "Ask @guide.md @explore @review\n\nThe user made the following comment regarding this file of guide.md: Check this\nDiff side: additions\n> Changed line",
    metadata: { displayText: "Ask @guide.md @explore @review", comments: [review], model: { modelID: "custom" } },
    files: [
      {
        uri: "data:text/plain;base64,YQ==",
        source,
        name: "guide.md",
        description: "Stored range",
        mention: { text: "@guide.md", start: 4, end: 13 },
      },
      { uri: "data:application/octet-stream;base64,AAEC", source: inline, name: "bytes.bin" },
    ],
    agents: [{ name: "explore", mention: { text: "@explore", start: 14, end: 22 } }],
    skills: [{ id: "review", mention: { text: "@review", start: 23, end: 30 } }],
  })
  expect(copyQueuedPrompt(item).files?.[2]?.uri).toBe("data:application/octet-stream;base64,AAEC")
  expect(item).toEqual(before)
})

test("queue edits retain opaque model-visible notes and hidden references when changing the display text", () => {
  const note = { type: "note", label: "Console", icon: "terminal", comment: "Check output" } as const
  const quote = { type: "quote", text: "Old answer" } as const
  const reference = { name: "log.txt", mime: "text/plain", path: "/repo/log.txt" }
  const source = { type: "uri", uri: "file:///repo/log.txt" } as const
  const item: SessionInboxUser = {
    id: "msg_queued",
    sessionID: "ses_queue",
    type: "user",
    delivery: "queue",
    time: { created: 1 },
    payload: {
      text: "> Old answer\n\nInspect this\n\nConsole notes visible to the model",
      metadata: { displayText: "Inspect this", comments: [quote, note], attachments: [reference] },
      files: [{ name: "log.txt", mime: "text/plain", data: "bG9n", source }],
      agents: [{ name: "explore" }],
      skills: [{ id: "review", name: "Review" }],
    },
  }
  const edit = extractQueuedPromptEdit(item)!
  expect(edit.draft).toEqual({ prompt: "Inspect this", attachments: [] })
  expect(buildQueuedPromptEdit(item, edit, { prompt: "Inspect the log", attachments: [] })).toEqual({
    text: "> Old answer\n\nInspect the log\n\nConsole notes visible to the model",
    metadata: { displayText: "Inspect the log", comments: [quote, note], attachments: [reference] },
    files: [{ name: "log.txt", uri: "data:text/plain;base64,bG9n", source }],
    agents: [{ name: "explore" }],
    skills: [{ id: "review" }],
  })
})
