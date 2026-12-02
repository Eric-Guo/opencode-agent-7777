import { expect, test } from "bun:test"
import { Schema } from "effect"
import { buildPromptRequest } from "./request"
import { extractPromptFromMessage, extractPromptFromQueued } from "./prompt"
import { createPromptAdmission } from "./retry"
import { PromptDraft, type PromptCard } from "./schema"
import { createPromptState } from "./state"
import { createComposerSubmission } from "./submission-state"

const quote: PromptCard = { type: "quote", text: "First\n\nLast" }
const readDraft = Schema.decodeUnknownSync(Schema.fromJsonString(PromptDraft))

test("a mixed follow-up round-trips transport mentions, editable text, cards and its retry ID", () => {
  const target = createPromptState({
    prompt: "  @review this  ",
    references: [{ type: "agent", name: "review", content: "@review", start: 2, end: 9 }],
    attachments: [],
  })
  target.addCard(quote)
  const request = buildPromptRequest(target.capture())
  expect(request.text).toBe("@review this\n\n> First\n>\n> Last")
  expect(request.agents?.[0].mention).toEqual({ text: "@review", start: 0, end: 7 })
  const wire = { sessionID: "ses", ...request, metadata: { ...request.metadata, agent: "7777" } }
  const admission = createPromptAdmission("server", wire)
  const saved = readDraft(JSON.stringify({ ...target.capture(), retry: admission.retry() }))
  const retried = buildPromptRequest(createPromptState(saved).capture())
  expect(
    createPromptAdmission(
      "server",
      { sessionID: "ses", ...retried, metadata: { ...retried.metadata, agent: "7777" } },
      saved.retry,
    ).input.id,
  ).toBe(admission.input.id)
  const payload = { text: request.text, metadata: wire.metadata, agents: request.agents }
  const expected: PromptDraft = {
    prompt: "@review this",
    attachments: [],
    references: [{ type: "agent", name: "review", content: "@review", start: 0, end: 7 }],
    cards: [{ type: "quote", text: "First\n\nLast" }],
  }
  expect(extractPromptFromMessage({ ...payload, type: "user", id: "msg", time: { created: 1 } })).toEqual(expected)
  expect(
    extractPromptFromQueued({
      type: "user",
      id: "msg",
      sessionID: "ses",
      delivery: "queue",
      time: { created: 1 },
      payload,
    }),
  ).toEqual(expected)
  const changed = createPromptState(saved)
  changed.addCard({ type: "quote", text: "another" })
  const updated = buildPromptRequest(changed.capture())
  expect(
    createPromptAdmission(
      "server",
      { ...wire, ...updated, metadata: { ...updated.metadata, agent: "7777" } },
      saved.retry,
    ).replay,
  ).toBe(false)
})

test("old drafts read cleanly and a new card prevents a failed send from overwriting the next draft", () => {
  const target = createPromptState(readDraft('{"prompt":"","attachments":[]}'))
  expect(target.dirty()).toBe(false)
  target.addCard(quote)
  const send = createComposerSubmission({ target })
  expect(target.dirty()).toBe(true)
  send.clear()
  target.addCard({ type: "quote", text: "newer" })
  expect(send.restore()).toBeUndefined()
  expect(target.capture()).toEqual({ prompt: "", attachments: [], cards: [{ type: "quote", text: "newer" }] })
})

test("a failed command restores its arguments alongside the latest card edits", () => {
  const target = createPromptState({ prompt: "/report x", attachments: [], cards: [quote] })
  const command = createComposerSubmission({ target })
  command.clear(true)
  target.restoreCards([{ type: "quote", text: "newer" }])
  expect(command.restore()?.prompt).toEqual({
    prompt: "/report x",
    attachments: [],
    cards: [{ type: "quote", text: "newer" }],
  })
})
