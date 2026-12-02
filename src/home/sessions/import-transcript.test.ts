import { describe, expect, test } from "bun:test"
import { readTranscript } from "./import-transcript"

const record = (type: string, fields: object) => ({ type, conversation_public_id: "source", ...fields })
const turn = (position: number, fields: object) =>
  record("turn", {
    turn: {
      position,
      role: "assistant",
      kind: "direct_reply",
      status: "completed",
      visibility: "visible",
      created_at: "2026-01-01T00:00:00Z",
      ...fields,
    },
  })
const records = [
  record("export", { format: "nexus.conversation.diagnostic", version: 1 }),
  record("conversation", { conversation: { public_id: "source", title: "Recovered" } }),
  turn(8, {
    active_variant: { content: "Displayed", prompt_text: "Question" },
    running_variant: { content: "Regeneration" },
  }),
  turn(3, { running_variant: { status: "running", content: "Partial" }, visibility: "hidden" }),
  record("task", { task: { name: "old tool invocation" } }),
  record("end", { counts: { export: 1, conversation: 1, turn: 2, task: 1, end: 1 } }),
]
describe("Nexus export import", () => {
  test("restores displayed text in timeline order and terminalizes an interrupted reply", () => {
    const result = readTranscript(JSON.stringify(records), "invalid")
    expect(result.title).toBe("Recovered")
    expect(result.history).toEqual([
      {
        role: "assistant",
        content: "Partial",
        prompt: "",
        created_at: "2026-01-01T00:00:00Z",
        visibility: "hidden",
        status: "canceled",
      },
      {
        role: "assistant",
        content: "Displayed",
        prompt: "Question",
        created_at: "2026-01-01T00:00:00Z",
        visibility: "visible",
        status: "completed",
      },
    ])
  })
  test("rejects truncated, mixed, malformed and duplicate records", () => {
    for (const list of [
      records.slice(0, -1),
      records.filter((r) => r.type !== "task"),
      records.with(2, { ...records[2], conversation_public_id: "other" }),
      records.with(2, turn(8, { role: "other" })),
      records.with(2, records[3]),
    ])
      expect(() => readTranscript(JSON.stringify(list), "invalid")).toThrow("invalid")
  })
})
